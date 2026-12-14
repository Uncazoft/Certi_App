import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { tiposPendientes } from '../evaluator-documents/evaluator-documents.rules';
import { estaConcluido, estaPendiente, faltantesExpediente, satisfaccionPromedio, SurveyQuestion, toCsv } from './reports.rules';
import { requireAdmin } from '../common/roles';
import { leerTodo } from '../common/leer-todo';

type JwtUser = { id: string; role: string; email: string };
const JUICIO_LABEL: Record<string, string> = { competente: 'Competente', aun_no_competente: 'Todavía no competente' };

/** Seguimiento administrativo: indicadores, informes y respaldo. Solo administradores. */
@Injectable()
export class ReportsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  /** Toda la tabla, por páginas (Supabase corta cada consulta en `max_rows`, 1000 por defecto). */
  private async rows<T = any>(table: string, columns = '*'): Promise<T[]> {
    const { filas, error } = await leerTodo<T>(() => this.supabase.admin.from(table).select(columns));
    if (error) throw new ConflictException(error);
    return filas;
  }

  private async procesosConDetalle() {
    const { filas, error } = await leerTodo(() => this.supabase.admin
      .from('certification_processes')
      .select('*, estandares ( codigo, nombre ), participants ( full_name, email ), users:evaluator_id ( full_name )')
      .order('created_at', { ascending: false }).order('id'));
    if (error) throw new ConflictException(error);
    return filas as any[];
  }

  async summary(user: JwtUser) {
    requireAdmin(user);
    const [
      procesos, usuarios, fichas, juicios, documentos, derechos, diagnosticos, cartas, planes, evidencias,
      respuestas, definiciones, certificaciones, documentosEvaluador,
    ] = await Promise.all([
      this.procesosConDetalle(),
      this.rows('users', 'id, full_name, email, phone, role, is_active'),
      this.rows('fichas_registro', 'status'),
      this.rows('process_judgments', 'process_id, result'),
      this.rows('documents', 'participant_id, type, status'),
      this.rows('process_rights_obligations', 'process_id, accepted'),
      this.rows('diagnostics', 'process_id, result'),
      this.rows('commitment_letters', 'process_id, signed'),
      this.rows('evaluation_plans', 'process_id, status'),
      this.rows('evidences', 'process_id, status'),
      this.rows('survey_responses', 'survey_definition_id, responses'),
      this.rows('survey_definitions', 'id, code, questions'),
      this.rows('certifications', 'user_id, type, status, expires_at, estandar_id, estandares ( codigo )'),
      this.rows('evaluator_documents', 'user_id, type, status'),
    ]);

    const procesosVivos = procesos.filter((p) => p.status !== 'CANCELADO');
    const vivos = new Set(procesosVivos.map((p) => p.id));
    const hechos = (lista: any[], campo: string, valor: unknown = true) =>
      new Set(lista.filter((x) => x[campo] === valor).map((x) => x.process_id));
    const conDerechos = hechos(derechos, 'accepted');
    const conCarta = hechos(cartas, 'signed');
    const conPlan = hechos(planes, 'status', 'aprobado');
    const conDiagnostico = new Set(diagnosticos.filter((d) => d.result).map((d) => d.process_id));

    const incompletos = procesos
      .filter((p) => estaPendiente(p.status))
      .map((p) => ({
        id: p.id,
        folio: p.folio,
        candidato: p.participants?.full_name ?? '—',
        estandar: p.estandares?.codigo ?? '—',
        evaluador: p.users?.full_name ?? '—',
        faltantes: faltantesExpediente({
          status: p.status,
          documentosValidados: documentos.filter((d) => d.participant_id === p.participant_id && d.status === 'validated').map((d) => d.type),
          derechos: conDerechos.has(p.id),
          diagnostico: conDiagnostico.has(p.id),
          carta: conCarta.has(p.id),
          planAcordado: conPlan.has(p.id),
          evidenciasPendientes: evidencias.filter((e) => e.process_id === p.id && e.status === 'pendiente').length,
        }),
      }))
      .filter((p) => p.faltantes.length);

    const satisfaccionDe = (code: string) => {
      const def = definiciones.find((d) => d.code === code);
      if (!def) return { respuestas: 0, promedio: null };
      const propias = respuestas.filter((r) => r.survey_definition_id === def.id).map((r) => r.responses);
      return { respuestas: propias.length, promedio: satisfaccionPromedio(propias, (def.questions ?? []) as SurveyQuestion[]) };
    };
    const encuestaEvaluacion = satisfaccionDe('ENCUESTA_SATISFACCION');
    const encuestaCertificacion = satisfaccionDe('ENCUESTA_PROCESO_CERTIFICACION');
    const promedios = [encuestaEvaluacion, encuestaCertificacion].filter((e) => e.promedio !== null && e.respuestas);
    const totalRespuestas = promedios.reduce((s, e) => s + e.respuestas, 0);

    const hoy = new Date().toISOString().slice(0, 10);
    const evaluadores = usuarios.filter((u) => u.role === 'EVALUADOR').map((u) => {
      const propios = procesosVivos.filter((p) => p.evaluator_id === u.id);
      return {
        id: u.id,
        nombre: u.full_name,
        correo: u.email,
        telefono: u.phone ?? null,
        activo: !!u.is_active,
        estandares: certificaciones
          .filter((c) => c.user_id === u.id && c.type === 'STANDARD' && c.status === 'vigente' && (!c.expires_at || c.expires_at >= hoy))
          .map((c) => c.estandares?.codigo).filter(Boolean),
        candidatos: new Set(propios.map((p) => p.participant_id)).size,
        procesos_activos: propios.filter((p) => estaPendiente(p.status)).length,
        procesos_concluidos: propios.filter((p) => estaConcluido(p.status)).length,
        documentos_pendientes: tiposPendientes(documentosEvaluador.filter((d) => d.user_id === u.id)).length,
      };
    });

    return {
      global: vistaGlobal(procesos, juicios, fichas, usuarios),
      candidatos_registrados: usuarios.filter((u) => u.role === 'CANDIDATO').length,
      fichas: {
        enviadas: fichas.filter((f) => f.status === 'enviada').length,
        validadas: fichas.filter((f) => f.status === 'validada').length,
        rechazadas: fichas.filter((f) => f.status === 'rechazada').length,
      },
      procesos: {
        pendientes: procesos.filter((p) => estaPendiente(p.status)).length,
        concluidos: procesos.filter((p) => estaConcluido(p.status)).length,
        cancelados: procesos.filter((p) => p.status === 'CANCELADO').length,
      },
      competentes: juicios.filter((j) => vivos.has(j.process_id) && j.result === 'competente').length,
      todavia_no_competentes: juicios.filter((j) => vivos.has(j.process_id) && j.result === 'aun_no_competente').length,
      expedientes_incompletos: incompletos,
      encuestas: {
        recibidas: respuestas.length,
        evaluacion: encuestaEvaluacion,
        certificacion: encuestaCertificacion,
        promedio_general: totalRespuestas
          ? Math.round((promedios.reduce((s, e) => s + (e.promedio as number) * e.respuestas, 0) / totalRespuestas) * 100) / 100
          : null,
      },
      evaluadores,
    };
  }

  /** Informe general: una fila por expediente, para abrir en Excel. */
  async processesCsv(user: JwtUser): Promise<string> {
    requireAdmin(user);
    const [procesos, juicios] = await Promise.all([
      this.procesosConDetalle(),
      this.rows('process_judgments', 'process_id, result, final_score, issued_at'),
    ]);
    const juicioDe = new Map(juicios.map((j) => [j.process_id, j]));
    const filas = procesos.map((p) => {
      const j = juicioDe.get(p.id);
      return [
        p.folio, p.participants?.full_name, p.participants?.email, p.estandares?.codigo, p.estandares?.nombre,
        p.users?.full_name, p.status, j ? JUICIO_LABEL[j.result] ?? j.result : '', j?.final_score ?? '',
        j?.issued_at?.slice(0, 10) ?? '', p.created_at?.slice(0, 10), p.completed_at?.slice(0, 10) ?? '',
      ];
    });
    await this.auditLogs.log({ user_id: user.id, action: 'REPORT_EXPORTED', entity: 'certification_processes', metadata: { filas: filas.length } });
    return toCsv([
      ['Folio', 'Candidato', 'Correo', 'Estándar', 'Nombre del estándar', 'Evaluador', 'Estado', 'Juicio', 'Puntaje', 'Fecha del juicio', 'Inicio', 'Fin'],
      ...filas,
    ]);
  }

  /** Respaldo de un expediente: todos sus registros y enlaces temporales a sus archivos. */
  async backup(processId: string, user: JwtUser) {
    requireAdmin(user);
    const { data: proceso } = await this.supabase.admin
      .from('certification_processes').select('*').eq('id', processId).maybeSingle();
    if (!proceso) throw new NotFoundException('Proceso de certificación no encontrado.');

    const tablas = [
      'certification_process_stages', 'process_rights_obligations', 'diagnostics', 'commitment_letters', 'evaluation_plans',
      'evaluation_reactivos', 'evaluation_cedulas', 'process_judgments', 'results_presentations', 'process_dictamenes',
      'survey_responses', 'certificate_requests', 'certificates', 'evidences',
    ];
    const lecturas = await Promise.all(tablas.map((t) => this.supabase.admin.from(t).select('*').eq('process_id', processId)));
    const registros = Object.fromEntries(tablas.map((t, i) => [t, lecturas[i].data ?? []]));

    // Las fotos de la evaluación son solo del evaluador y del Admin.
    const visibles = (registros['evidences'] as any[]).filter((e) => e.evidence_type !== 'foto_evaluacion' || user.role === 'ADMIN');
    registros['evidences'] = visibles;
    const archivos = await Promise.all(visibles.map(async (e) => {
      const { data } = await this.supabase.admin.storage.from('evidences').createSignedUrl(e.file_path, 60 * 30);
      return { id: e.id, nombre: e.file_name, tipo: e.evidence_type, estado: e.status, url: data?.signedUrl ?? null };
    }));
    await this.auditLogs.log({ user_id: user.id, action: 'PROCESS_BACKUP_EXPORTED', entity: 'certification_processes', entityid: processId });
    return { generado: new Date().toISOString(), proceso, registros, archivos };
  }

  /** Informe gráfico: fotos tomadas durante los procesos, las más recientes primero. */
  async photos(user: JwtUser) {
    // Las fotos de la evaluación las ven el evaluador y el Admin; el super admin no.
    if (user.role !== 'ADMIN') throw new ForbiddenException('El informe gráfico es solo para la administración.');
    const { data, error } = await this.supabase.admin
      .from('evidences')
      .select('id, process_id, file_path, file_name, description, created_at, mime_type')
      .eq('evidence_type', 'foto_evaluacion')
      .order('created_at', { ascending: false })
      .limit(60);
    if (error) throw new ConflictException(error.message);
    const fotos = ((data ?? []) as any[]).filter((f) => f.mime_type?.startsWith('image/'));
    const procesos = await this.procesosConDetalle();
    const deExpedientes = fotos.map((f) => {
      const p = procesos.find((x) => x.id === f.process_id);
      return {
        id: f.id, file_path: f.file_path as string, descripcion: f.description, fecha: f.created_at as string,
        folio: p?.folio ?? '', candidato: p?.participants?.full_name ?? '', estandar: p?.estandares?.codigo ?? '',
      };
    });

    // Fotos de la evaluación subidas por grupo (una por grupo, no por candidato).
    const { data: delGrupo } = await this.supabase.admin
      .from('group_evidences')
      .select('id, group_id, file_path, descripcion, subido_at, mime_type, groups ( name )')
      .eq('tipo', 'foto_evaluacion')
      .order('subido_at', { ascending: false })
      .limit(60);
    const deGrupos = ((delGrupo ?? []) as any[]).filter((f) => f.mime_type?.startsWith('image/')).map((f) => {
      const p = procesos.find((x) => x.group_id === f.group_id);
      return {
        id: f.id, file_path: f.file_path as string, descripcion: f.descripcion, fecha: f.subido_at as string,
        folio: '', candidato: `Grupo ${f.groups?.name ?? ''}`.trim(), estandar: p?.estandares?.codigo ?? '',
      };
    });

    const todas = [...deExpedientes, ...deGrupos].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 60);
    return Promise.all(todas.map(async ({ file_path, ...f }) => {
      const { data: url } = await this.supabase.admin.storage.from('evidences').createSignedUrl(file_path, 60 * 30);
      return { ...f, url: url?.signedUrl ?? null };
    }));
  }
}

/**
 * Visión global para el Super Admin (con los mismos datos del resumen): tendencia
 * de 6 meses, estándares con más procesos, tasa de competencia, tiempo promedio
 * de certificación y embudo de conversión.
 */
export function vistaGlobal(procesos: any[], juicios: any[], fichas: any[], usuarios: any[], ahora = new Date()) {
  const mesDe = (f: string | null | undefined) => (f ? String(f).slice(0, 7) : null);
  const meses: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth() - i, 1));
    meses.push(d.toISOString().slice(0, 7));
  }
  const porMes = meses.map((mes) => ({
    mes,
    iniciados: procesos.filter((p) => mesDe(p.created_at) === mes).length,
    concluidos: procesos.filter((p) => estaConcluido(p.status) && mesDe(p.completed_at) === mes).length,
  }));

  const vivos = procesos.filter((p) => p.status !== 'CANCELADO');
  const competentesPorProceso = new Set(juicios.filter((j) => j.result === 'competente').map((j) => j.process_id));
  const conteo = new Map<string, { codigo: string; nombre: string; procesos: number; competentes: number }>();
  for (const p of vivos) {
    const codigo = p.estandares?.codigo ?? 'Sin estándar';
    const fila = conteo.get(codigo) ?? { codigo, nombre: p.estandares?.nombre ?? '', procesos: 0, competentes: 0 };
    fila.procesos++;
    if (competentesPorProceso.has(p.id)) fila.competentes++;
    conteo.set(codigo, fila);
  }
  const porEstandar = [...conteo.values()].sort((a, b) => b.procesos - a.procesos || a.codigo.localeCompare(b.codigo)).slice(0, 8);

  const idsVivos = new Set(vivos.map((p) => p.id));
  const comp = juicios.filter((j) => idsVivos.has(j.process_id) && j.result === 'competente').length;
  const noComp = juicios.filter((j) => idsVivos.has(j.process_id) && j.result === 'aun_no_competente').length;
  const duraciones = procesos
    .filter((p) => estaConcluido(p.status) && p.created_at && p.completed_at)
    .map((p) => (new Date(p.completed_at).getTime() - new Date(p.created_at).getTime()) / 86_400_000)
    .filter((d) => d >= 0);

  return {
    porMes,
    porEstandar,
    tasaCompetencia: comp + noComp ? Math.round((comp / (comp + noComp)) * 100) : null,
    diasPromedio: duraciones.length ? Math.round(duraciones.reduce((s, d) => s + d, 0) / duraciones.length) : null,
    embudo: [
      { etapa: 'Candidatos registrados', total: usuarios.filter((u) => u.role === 'CANDIDATO').length },
      { etapa: 'Fichas enviadas', total: fichas.filter((f) => f.status !== 'borrador').length },
      { etapa: 'Procesos iniciados', total: vivos.length },
      { etapa: 'Juicio competente', total: comp },
      { etapa: 'Procesos concluidos', total: procesos.filter((p) => estaConcluido(p.status)).length },
    ],
  };
}
