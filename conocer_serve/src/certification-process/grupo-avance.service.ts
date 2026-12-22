import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { JwtUser } from './certification-process.service';
import { accesoEtapa } from './process-rules';
import { ADMIN_ROLES } from '../common/roles';

/** Lo que el evaluador ve de cada candidato en la vista del grupo. */
export interface AvanceCandidato {
  process_id: string;
  folio: string;
  nombre: string;
  email: string | null;
  status: string;
  /** Estado de cada etapa (pending / in_progress / completed / skipped). */
  etapas: Record<string, string>;
  derechos_aceptados: boolean;
  diagnostico: { estado: 'pendiente' | 'enviado' | 'calificado'; modalidad: string | null; resultado: string | null };
  carta_firmada: boolean;
  plan: string | null;
  /** El candidato pidió cambios al plan y el evaluador aún no lo reenvía. */
  plan_cambios: { comentarios: string | null } | null;
  evidencias: { total: number; pendientes: number; validadas: number; rechazadas: number; productos_entregados: number };
  instrumento: { evaluados: number; total: number };
  juicio: string | null;
  resultados: { presentados: boolean; conforme: boolean | null };
  tramite: string | null;
}

/**
 * Vista del grupo para el evaluador: las etapas (con lo que el grupo ya
 * tiene abierto) y el avance de cada candidato en cada una — quién hizo el
 * diagnóstico, quién subió evidencias, a quién le falta qué.
 */
@Injectable()
export class GrupoAvanceService {
  constructor(private readonly supabase: SupabaseService) {}

  async avance(groupId: string, user: JwtUser) {
    const db = this.supabase.admin;
    const { data: grupo } = await db.from('groups').select('*').eq('id', groupId).maybeSingle<Record<string, any>>();
    if (!grupo) throw new NotFoundException('Grupo no encontrado.');

    const { data: todos } = await db.from('certification_processes')
      .select('*, participants ( full_name, email ), estandares ( id, codigo, nombre )')
      .eq('group_id', groupId).neq('status', 'CANCELADO');
    let procesos = (todos ?? []) as Record<string, any>[];

    const esAdmin = ADMIN_ROLES.includes(user.role);
    if (!esAdmin) {
      if (user.role !== 'EVALUADOR') throw new ForbiddenException('No tienes acceso a este grupo.');
      const esDelGrupo = grupo.evaluator_id === user.id;
      procesos = esDelGrupo ? procesos : procesos.filter((p) => p.evaluator_id === user.id);
      if (!procesos.length && !esDelGrupo) throw new ForbiddenException('No eres evaluador de este grupo.');
    }

    const ids = procesos.map((p) => p.id);
    const estandar = procesos[0]?.estandares ?? null;
    const vacio = { data: [] as any[] };
    const enIds = (tabla: string, cols: string) => (ids.length ? db.from(tabla).select(cols).in('process_id', ids) : Promise.resolve(vacio));

    const [stagesR, rightsR, diagR, cartaR, planR, evR, reactR, juicioR, resR, tramR, guiasR] = await Promise.all([
      enIds('certification_process_stages', 'process_id, stage_code, status, certification_stage_catalog ( name, stage_order, is_active )'),
      enIds('process_rights_obligations', 'process_id, accepted'),
      enIds('diagnostics', 'process_id, result, data'),
      enIds('commitment_letters', 'process_id, signed'),
      enIds('evaluation_plans', 'process_id, status, criteria'),
      enIds('evidences', 'process_id, status, evidence_type, guia_id'),
      enIds('evaluation_reactivos', 'process_id, respuesta'),
      enIds('process_judgments', 'process_id, result'),
      enIds('results_presentations', 'process_id, presented_at, participant_accepted'),
      enIds('certificate_requests', 'process_id, status'),
      estandar ? db.from('guias_observacion').select('id, tipo, reactivos ( id )').eq('estandar_id', estandar.id).eq('vigente', true) : Promise.resolve(vacio),
    ]);

    const porProceso = <T extends { process_id: string }>(rows: T[] | null) => {
      const m = new Map<string, T[]>();
      for (const r of rows ?? []) m.set(r.process_id, [...(m.get(r.process_id) ?? []), r]);
      return m;
    };
    const uno = <T extends { process_id: string }>(rows: T[] | null) => new Map((rows ?? []).map((r) => [r.process_id, r]));

    const stages = porProceso(stagesR.data as any[]);
    const rights = uno(rightsR.data as any[]);
    const diags = uno(diagR.data as any[]);
    const cartas = uno(cartaR.data as any[]);
    const planes = uno(planR.data as any[]);
    const evid = porProceso(evR.data as any[]);
    const react = porProceso(reactR.data as any[]);
    const juicios = uno(juicioR.data as any[]);
    const resultados = uno(resR.data as any[]);
    const tramites = porProceso(tramR.data as any[]);

    const guias = (guiasR.data ?? []) as any[];
    const totalReactivos = guias.reduce((n, g) => n + (g.reactivos?.length ?? 0), 0);
    const productos = new Set(guias.filter((g) => g.tipo === 'lista_cotejo').map((g) => g.id));

    // Etapas activas en orden (catálogo) y si el grupo ya las tiene abiertas.
    const catalogo = new Map<string, { code: string; nombre: string; orden: number }>();
    for (const s of (stagesR.data ?? []) as any[]) {
      const c = s.certification_stage_catalog;
      if (c?.is_active === false || catalogo.has(s.stage_code)) continue;
      catalogo.set(s.stage_code, { code: s.stage_code, nombre: c?.name ?? s.stage_code, orden: c?.stage_order ?? 0 });
    }
    const visibles: string[] = grupo.etapas_visibles ?? [];
    const etapas = [...catalogo.values()].sort((a, b) => a.orden - b.orden).map((e) => ({
      ...e,
      visible: accesoEtapa(e.code, true, visibles, false),
      siempre_visible: e.code === 'DERECHOS_OBLIGACIONES',
      completados: procesos.filter((p) => ['completed', 'skipped'].includes(
        (stages.get(p.id) ?? []).find((s: any) => s.stage_code === e.code)?.status)).length,
    }));

    const candidatos: AvanceCandidato[] = procesos.map((p): AvanceCandidato => {
      const d = diags.get(p.id) as any;
      const evs = (evid.get(p.id) ?? []) as any[];
      const productosEv = evs.filter((e) => e.evidence_type !== 'diagnostico');
      const fotoDiag = evs.some((e) => e.evidence_type === 'diagnostico');
      const resp = (react.get(p.id) ?? []) as any[];
      const r = resultados.get(p.id) as any;
      const tram = ((tramites.get(p.id) ?? []) as any[]).find((t) => !['rechazada', 'cancelada'].includes(t.status));
      return {
        process_id: p.id,
        folio: p.folio,
        nombre: p.participants?.full_name ?? p.folio,
        email: p.participants?.email ?? null,
        status: p.status,
        etapas: Object.fromEntries(((stages.get(p.id) ?? []) as any[]).map((s) => [s.stage_code, s.status])),
        derechos_aceptados: !!(rights.get(p.id) as any)?.accepted,
        diagnostico: {
          estado: d?.result ? 'calificado' : (d?.data?.submitted_at || fotoDiag) ? 'enviado' : 'pendiente',
          modalidad: d?.data?.modality ?? null,
          resultado: d?.result ?? null,
        },
        carta_firmada: !!(cartas.get(p.id) as any)?.signed,
        plan: (planes.get(p.id) as any)?.status ?? null,
        plan_cambios: (planes.get(p.id) as any)?.criteria?.cambios_solicitados ?? null,
        evidencias: {
          total: productosEv.length,
          pendientes: productosEv.filter((e) => e.status === 'pendiente').length,
          validadas: productosEv.filter((e) => e.status === 'validada').length,
          rechazadas: productosEv.filter((e) => e.status === 'rechazada' || e.status === 'requiere_correccion').length,
          productos_entregados: new Set(productosEv.filter((e) => e.guia_id && productos.has(e.guia_id)).map((e) => e.guia_id)).size,
        },
        instrumento: { evaluados: resp.filter((x) => x.respuesta !== null).length, total: totalReactivos },
        juicio: (juicios.get(p.id) as any)?.result ?? null,
        resultados: { presentados: !!r?.presented_at, conforme: r?.participant_accepted ?? null },
        tramite: tram?.status ?? null,
      };
    }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

    return {
      grupo: { id: grupo.id, nombre: grupo.name },
      estandar: estandar ? { codigo: estandar.codigo, nombre: estandar.nombre } : null,
      productos_requeridos: productos.size,
      etapas,
      candidatos,
    };
  }
}
