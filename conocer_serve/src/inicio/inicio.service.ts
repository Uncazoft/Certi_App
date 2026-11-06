import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { ADMIN_ROLES } from '../common/roles';
import { tiposPendientes } from '../evaluator-documents/evaluator-documents.rules';
import { ALWAYS_VISIBLE_STAGES } from '../certification-process/certification-process.service';
import { calcularTurno, DatosTurno, EtapaTurno, NOMBRE_ETAPA, PasoTurno, pasosDe, ResultadoTurno } from './turno';
import { leerTodo } from '../common/leer-todo';

type JwtUser = { id: string; role: string; email: string };
type Fila = Record<string, any>;

/** Las mismas 4 fases del expediente (process-workspace FASES). */
const FASES: { id: string; titulo: string; codigos: string[] }[] = [
  { id: 'inicio', titulo: 'Inicio del proceso', codigos: ['DERECHOS_OBLIGACIONES', 'DIAGNOSTICO', 'CARTA_COMPROMISO'] },
  { id: 'evaluacion', titulo: 'Evaluación', codigos: ['PREPARACION_EVALUACION', 'RECOPILACION_EVIDENCIAS', 'EMISION_JUICIO'] },
  { id: 'resultados', titulo: 'Resultados y dictamen', codigos: ['PRESENTACION_RESULTADOS', 'RATIFICACION_DICTAMEN'] },
  { id: 'certificacion', titulo: 'Certificación', codigos: ['TRAMITE_CERTIFICADO', 'ENCUESTA_PROCESO_CERTIFICACION'] },
];
const faseDe = (codigo: string | null) => {
  const f = codigo ? FASES.find((x) => x.codigos.includes(codigo)) : null;
  return f ? { id: f.id, titulo: f.titulo } : null;
};

/** Estados en los que el expediente ya no tiene trabajo. */
const CERRADOS = ['CANCELADO', 'CIERRE'];
/** Estados con trabajo por hacer (los de PROCESS_TRANSITIONS menos CERRADOS). */
const ABIERTOS = ['PREPARACION', 'DIAGNOSTICO', 'EVALUACION', 'DICTAMEN', 'AUN_NO_COMPETENTE', 'RESULTADOS', 'TRAMITE', 'EMISION'];
/** Cuántos ids caben en un `.in()` sin pasarse del largo de la URL. */
const LOTE = 150;
/** Días que cubre la agenda del evaluador. */
const DIAS_AGENDA = 7;

export interface ExpedienteInicio {
  id: string;
  folio: string;
  status: string;
  estandar: { codigo: string; nombre: string } | null;
  candidato: string | null;
  evaluador: string | null;
  grupo: string | null;
  turno: ResultadoTurno;
  /** Los pasos del turno que le tocan a quien consulta. */
  misPasos: PasoTurno[];
  fase: { id: string; titulo: string } | null;
  avance: { hechas: number; total: number };
  /** Solo con el plan acordado: cuándo y dónde se evalúa. */
  evaluacion: { fecha: string | null; fin: string | null; lugar: string | null; horario: string | null; modalidad: string | null } | null;
}

/**
 * Pestaña Inicio: "qué me toca hoy" para cada rol, en una sola llamada.
 * Junta los datos de todos los expedientes del usuario por lote (nunca uno
 * por uno) y aplica el motor de turno.
 */
@Injectable()
export class InicioService {
  constructor(private readonly supabase: SupabaseService) {}

  async inicio(user: JwtUser) {
    if (user.role === 'CANDIDATO') return this.inicioCandidato(user);
    if (user.role === 'EVALUADOR') return this.inicioEvaluador(user);
    if (ADMIN_ROLES.includes(user.role)) return this.inicioAdmin(user);
    return { rol: user.role };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  POR ROL
  // ════════════════════════════════════════════════════════════════════════

  private async inicioCandidato(user: JwtUser) {
    // Solo lectura: si todavía no es participante, no tiene expedientes.
    const { data: participante } = await this.supabase.admin
      .from('participants').select('id').eq('user_id', user.id).maybeSingle();

    const [procesos, { data: fichas }, { data: certificados }] = await Promise.all([
      participante ? this.procesos((q) => q.eq('participant_id', participante.id)) : Promise.resolve([]),
      this.supabase.admin.from('fichas_registro')
        .select('id, estandar_codigo, estandar_nombre, status, motivo_rechazo, submitted_at, created_at')
        .eq('user_id', user.id).order('created_at', { ascending: false }),
      participante
        ? this.supabase.admin.from('certificates')
          .select('id, process_id, folio, verification_token, status, issued_at')
          .eq('participant_id', participante.id).order('issued_at', { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);

    return {
      rol: 'CANDIDATO' as const,
      expedientes: await this.conTurno(procesos, user),
      fichas: fichas ?? [],
      certificados: certificados ?? [],
    };
  }

  private async inicioEvaluador(user: JwtUser) {
    const [procesos, { data: documentos }] = await Promise.all([
      this.procesos((q) => q.eq('evaluator_id', user.id)),
      this.supabase.admin.from('evaluator_documents').select('type, status').eq('user_id', user.id),
    ]);
    const expedientes = await this.conTurno(procesos.filter((p) => !CERRADOS.includes(p.status)), user);

    // Evaluaciones acordadas de hoy a DIAS_AGENDA días.
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const limite = new Date(hoy); limite.setDate(limite.getDate() + DIAS_AGENDA);
    const agenda = expedientes
      .filter((e) => e.evaluacion?.fecha)
      .filter((e) => { const f = new Date(e.evaluacion!.fecha!); return f >= hoy && f < limite; })
      .sort((a, b) => a.evaluacion!.fecha!.localeCompare(b.evaluacion!.fecha!))
      .map((e) => ({ process_id: e.id, folio: e.folio, candidato: e.candidato, estandar: e.estandar?.codigo ?? null, ...e.evaluacion! }));

    const docs = documentos ?? [];
    return {
      rol: 'EVALUADOR' as const,
      expedientes,
      agenda,
      documentos: {
        // Igual que el resto del sistema: tipos requeridos sin un documento validado.
        pendientes: tiposPendientes(docs as { type: string; status: string }[]).length,
        rechazados: docs.filter((d) => d.status === 'rejected').length,
      },
    };
  }

  private async inicioAdmin(user: JwtUser) {
    const [procesos, { data: fichas }, { data: docsEvaluador }, { data: cotizaciones }, { data: actividad }, auditoria] = await Promise.all([
      this.procesos((q) => q.in('status', ABIERTOS)),
      this.supabase.admin.from('fichas_registro')
        .select('id, estandar_codigo, submitted_at, created_at, users!user_id ( full_name )')
        .eq('status', 'enviada').order('created_at', { ascending: true }),
      this.supabase.admin.from('evaluator_documents')
        .select('user_id, created_at').eq('status', 'pending').order('created_at', { ascending: true }),
      this.supabase.admin.from('quote_requests')
        .select('id, nombre, organizacion, estandar, created_at').eq('status', 'nueva').order('created_at', { ascending: true }),
      this.supabase.admin.from('notifications')
        .select('id, type, title, message, read, created_at').eq('target_role', 'ADMIN')
        .order('created_at', { ascending: false }).limit(10),
      user.role === 'SUPER_ADMIN'
        ? this.supabase.admin.from('audit_logs').select('id, action, entity_type, created_at, users ( full_name )')
          .order('created_at', { ascending: false }).limit(10).then((r) => r.data ?? [])
        : Promise.resolve(null),
    ]);
    const [expedientes, nombresEvaluador] = await Promise.all([
      this.conTurno(procesos, user),
      this.enLotes('users', 'id, full_name', (docsEvaluador ?? []).map((d) => d.user_id), 'id'),
    ]);

    /** Expedientes con un paso del admin en esa etapa. */
    const porEtapa = (codigo: string) => expedientes.filter((e) => e.misPasos.some((p) => p.etapa === codigo));
    const casoExp = (e: ExpedienteInicio) => ({
      process_id: e.id, nombre: e.candidato ?? e.folio, detalle: e.misPasos.map((p) => p.accion).join(' · '), desde: e.turno.desde,
    });
    const filaBandeja = (clave: string, titulo: string, casos: { desde: string | null }[], destino: string) => ({
      clave, titulo, destino, total: casos.length,
      // Dato informativo (no hay plazos): cuánto lleva esperando el caso más antiguo.
      masAntigua: casos.map((c) => c.desde).filter(Boolean).sort()[0] ?? null,
      casos: casos.slice(0, 3),
    });

    // Documentos de evaluador: una fila por evaluador, no por archivo.
    const porEvaluador = new Map<string, { nombre: string; desde: string | null; archivos: number }>();
    for (const d of docsEvaluador ?? []) {
      const previo = porEvaluador.get(d.user_id);
      if (previo) previo.archivos += 1;
      else porEvaluador.set(d.user_id, { nombre: nombresEvaluador.find((u) => u.id === d.user_id)?.full_name ?? 'Evaluador', desde: d.created_at, archivos: 1 });
    }

    const bandeja = [
      filaBandeja('fichas', 'Fichas por validar', ((fichas ?? []) as Fila[]).map((f) => ({
        id: f.id, nombre: f.users?.full_name ?? 'Candidato', detalle: f.estandar_codigo, desde: f.submitted_at ?? f.created_at,
      })), 'solicitudes'),
      filaBandeja('ratificaciones', 'Juicios por ratificar', porEtapa('RATIFICACION_DICTAMEN').map(casoExp), 'dictamen'),
      filaBandeja('tramites', 'Trámites de certificado', porEtapa('TRAMITE_CERTIFICADO').map(casoExp), 'certificados'),
      filaBandeja('instrumentos', 'Estándares sin instrumento de evaluación', porEtapa('RECOPILACION_EVIDENCIAS').map(casoExp), 'estandares'),
      filaBandeja('documentos', 'Documentos de evaluadores por validar', [...porEvaluador].map(([id, v]) => ({
        id, nombre: v.nombre, detalle: `${v.archivos} ${v.archivos === 1 ? 'archivo' : 'archivos'}`, desde: v.desde,
      })), 'usuarios'),
      filaBandeja('cotizaciones', 'Cotizaciones nuevas', (cotizaciones ?? []).map((c) => ({
        id: c.id, nombre: c.organizacion || c.nombre, detalle: c.estandar, desde: c.created_at,
      })), 'reportes'),
    ];

    const enCurso = expedientes.filter((e) => e.turno.estado === 'en_curso');
    return {
      rol: user.role as 'ADMIN' | 'SUPER_ADMIN',
      bandeja,
      porFase: FASES.map((f) => ({ id: f.id, titulo: f.titulo, total: enCurso.filter((e) => e.fase?.id === f.id).length })),
      // Informativo: los que llevan más tiempo en su etapa actual.
      sinMovimiento: enCurso
        .filter((e) => e.turno.desde)
        .sort((a, b) => a.turno.desde!.localeCompare(b.turno.desde!))
        .slice(0, 5)
        .map((e) => ({
          process_id: e.id, folio: e.folio, candidato: e.candidato, evaluador: e.evaluador,
          etapa: e.turno.etapaActual ? NOMBRE_ETAPA[e.turno.etapaActual] ?? e.turno.etapaActual : null, desde: e.turno.desde,
        })),
      actividad: actividad ?? [],
      ...(auditoria ? { auditoria } : {}),
    };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  DATOS POR LOTE + MOTOR DE TURNO
  // ════════════════════════════════════════════════════════════════════════

  private async procesos(filtro: (q: any) => any): Promise<Fila[]> {
    const { filas } = await leerTodo(() => filtro(this.supabase.admin.from('certification_processes')
      .select('id, folio, status, estandar_id, participant_id, evaluator_id, created_at, estandares ( codigo, nombre ), groups ( name ), participants ( full_name ), users:evaluator_id ( full_name )'))
      .order('created_at', { ascending: false }).order('id'));
    return filas;
  }

  /** Filas de `tabla` cuyo `columna` está en `ids`, en lotes de LOTE. */
  private async enLotes(tabla: string, columnas: string, ids: string[], columna = 'process_id', extra?: (q: any) => any): Promise<Fila[]> {
    const unicos = [...new Set(ids.filter(Boolean))];
    const lotes: string[][] = [];
    for (let i = 0; i < unicos.length; i += LOTE) lotes.push(unicos.slice(i, i + LOTE));
    const partes = await Promise.all(lotes.map(async (lote) => {
      // Un lote puede traer más de 1000 filas (p. ej. ~10 etapas por expediente): se lee por páginas.
      const { filas } = await leerTodo<Fila>(() => {
        const q = this.supabase.admin.from(tabla).select(columnas).in(columna, lote);
        return extra ? extra(q) : q;
      });
      return filas;
    }));
    return partes.flat();
  }

  private async conTurno(procesos: Fila[], user: JwtUser): Promise<ExpedienteInicio[]> {
    if (!procesos.length) return [];
    const ids = procesos.map((p) => p.id);
    const estandares = procesos.map((p) => p.estandar_id);

    const [
      etapas, derechos, diagnosticos, cartas, planes, evidencias, reactivos,
      precalificaciones, juicios, resultados, dictamenes, tramites, respuestas, encuestaDef, guias,
    ] = await Promise.all([
      this.enLotes('certification_process_stages',
        'process_id, stage_code, status, metadata, started_at, completed_at, certification_stage_catalog ( stage_order, is_active )', ids),
      this.enLotes('process_rights_obligations', 'process_id, accepted', ids),
      this.enLotes('diagnostics', 'process_id, result, data', ids),
      this.enLotes('commitment_letters', 'process_id, signed', ids),
      this.enLotes('evaluation_plans', 'process_id, status, planned_start, planned_end, location, modality, criteria', ids),
      this.enLotes('evidences', 'process_id, guia_id, status, evidence_type', ids),
      this.enLotes('evaluation_reactivos', 'process_id, respuesta', ids),
      this.enLotes('process_precalificaciones', 'process_id', ids),
      this.enLotes('process_judgments', 'process_id, result', ids),
      this.enLotes('results_presentations', 'process_id, presented_at, participant_accepted', ids),
      this.enLotes('process_dictamenes', 'process_id, decision, decided_at', ids, 'process_id', (q) => q.eq('vigente', true)),
      this.enLotes('certificate_requests', 'process_id, status, tramite_estado, modalidad_entrega', ids),
      this.enLotes('survey_responses', 'process_id, survey_definition_id', ids),
      this.supabase.admin.from('survey_definitions').select('id').eq('code', 'ENCUESTA_PROCESO_CERTIFICACION').maybeSingle()
        .then((r) => r.data as Fila | null),
      this.enLotes('guias_observacion', 'id, estandar_id, tipo, reactivos ( id )', estandares, 'estandar_id', (q) => q.eq('vigente', true)),
    ]);

    const de = <T extends Fila>(filas: T[], id: string) => filas.filter((f) => f.process_id === id);
    const unoDe = <T extends Fila>(filas: T[], id: string) => filas.find((f) => f.process_id === id) ?? null;

    return procesos.map((p): ExpedienteInicio => {
      const propias: EtapaTurno[] = de(etapas, p.id)
        .filter((s) => s.certification_stage_catalog?.is_active !== false)
        .map((s) => ({
          stage_code: s.stage_code,
          stage_order: s.certification_stage_catalog?.stage_order ?? 0,
          status: s.status,
          candidate_access: ALWAYS_VISIBLE_STAGES.includes(s.stage_code) || s.metadata?.candidate_enabled === true,
          started_at: s.started_at ?? null,
          completed_at: s.completed_at ?? null,
        }));

      const dg = unoDe(diagnosticos, p.id);
      const plan = unoDe(planes, p.id);
      const evs = de(evidencias, p.id);
      const tramite = unoDe(tramites, p.id);
      const dictamen = de(dictamenes, p.id).sort((a, b) => String(b.decided_at).localeCompare(String(a.decided_at)))[0] ?? null;
      const presentacion = unoDe(resultados, p.id);

      // Productos = guías tipo lista de cotejo del estándar; una entrega rechazada no cuenta.
      const guiasEstandar = guias.filter((g) => g.estandar_id === p.estandar_id);
      const productos = guiasEstandar.filter((g) => g.tipo === 'lista_cotejo');
      const productosFaltantes = productos.filter((g) => !evs.some((e) => e.guia_id === g.id && e.status !== 'rechazada')).length;
      // Instrumento: si ya se inició, cuentan sus filas; si no, los reactivos vigentes del estándar.
      const filasInstrumento = de(reactivos, p.id);
      const reactivosEstandar = guiasEstandar.reduce((n, g) => n + (g.reactivos?.length ?? 0), 0);
      const reactivosFaltantes = filasInstrumento.length
        ? filasInstrumento.filter((r) => r.respuesta === null || r.respuesta === undefined).length
        : reactivosEstandar;

      const datos: DatosTurno = {
        estadoProceso: p.status,
        derechosAceptados: !!unoDe(derechos, p.id)?.accepted,
        diagnostico: {
          modalidad: dg?.data?.modality ?? null,
          respuestasEnviadas: !!dg?.data?.submitted_at,
          fotoSubida: evs.some((e) => e.evidence_type === 'diagnostico'),
          firmaCandidato: !!(dg?.data?.candidate_signature || dg?.data?.firma_papel),
          resultado: dg?.result ?? null,
          decision: dg?.data?.decision ?? null,
        },
        cartaFirmada: !!unoDe(cartas, p.id)?.signed,
        plan: plan?.status ?? null,
        evidencias: {
          // Igual que completeEvidenceStage: cuenta cualquier evidencia pendiente del expediente.
          porValidar: evs.filter((e) => e.status === 'pendiente').length,
          productosFaltantes,
          instrumentoConfigurado: filasInstrumento.length > 0 || reactivosEstandar > 0,
          reactivosFaltantes,
        },
        precalificacion: !!unoDe(precalificaciones, p.id),
        juicio: unoDe(juicios, p.id)?.result ?? null,
        resultados: {
          presentados: !!presentacion?.presented_at,
          respondidos: presentacion?.participant_accepted !== null && presentacion?.participant_accepted !== undefined,
        },
        dictamen: dictamen?.decision ?? null,
        tramite: tramite ? {
          status: tramite.status, tramite_estado: tramite.tramite_estado ?? null, preferenciasElegidas: !!tramite.modalidad_entrega,
        } : null,
        encuestaProcesoContestada: !!encuestaDef && de(respuestas, p.id).some((r) => r.survey_definition_id === encuestaDef.id),
      };

      const turno = calcularTurno(propias, datos);
      const acordado = plan?.status === 'aprobado';
      return {
        id: p.id,
        folio: p.folio,
        status: p.status,
        estandar: p.estandares ? { codigo: p.estandares.codigo, nombre: p.estandares.nombre } : null,
        candidato: p.participants?.full_name ?? null,
        evaluador: p.users?.full_name ?? null,
        grupo: p.groups?.name ?? null,
        turno,
        misPasos: pasosDe(user.role, turno),
        fase: faseDe(turno.etapaActual),
        avance: { hechas: propias.filter((s) => s.status === 'completed').length, total: propias.length },
        evaluacion: acordado ? {
          fecha: plan.criteria?.evaluacion?.fecha ?? plan.planned_start ?? null,
          fin: plan.planned_end ?? null,
          lugar: plan.criteria?.evaluacion?.lugar ?? plan.location ?? null,
          horario: plan.criteria?.evaluacion?.horario ?? null,
          modalidad: plan.modality ?? null,
        } : null,
      };
    });
  }
}
