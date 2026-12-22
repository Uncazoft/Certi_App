import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { ADMIN_ROLES } from '../common/roles';
import { tiposPendientes } from '../evaluator-documents/evaluator-documents.rules';
import { ALWAYS_VISIBLE_STAGES } from '../certification-process/certification-process.service';
import { accesoEtapa } from '../certification-process/process-rules';
import { calcularTurno, DatosTurno, EtapaRuta, EtapaTurno, NOMBRE_ETAPA, PasoTurno, pasosDe, ResultadoTurno, rutaDelCandidato } from './turno';
import { leerTodo } from '../common/leer-todo';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { requireAdmin } from '../common/roles';
import { CredencialInicio, clasificarCredencial, necesitaAviso, vigentesPorClave } from './credenciales';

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
/** Inscripción suspendida: conserva todo, pero no aparece en "Te toca" ni recibe recordatorios. */
const suspendido = (p: { inscripcion_estado?: string | null }) => p.inscripcion_estado === 'suspendida';
/** Cuántos ids caben en un `.in()` sin pasarse del largo de la URL. */
const LOTE = 150;
/** Horas mínimas entre dos recordatorios al mismo candidato del mismo expediente. */
const HORAS_ENTRE_RECORDATORIOS = 20;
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
  /** Correo del candidato (para la lista de participantes y el CSV). */
  email: string | null;
  /** activa | suspendida */
  inscripcion: string;
  suspendidoMotivo: string | null;
  turno: ResultadoTurno;
  /** Nombre de turno.etapaActual, como en el expediente. */
  etapaNombre: string | null;
  /** Los pasos del turno que le tocan a quien consulta. */
  misPasos: PasoTurno[];
  fase: { id: string; titulo: string } | null;
  avance: { hechas: number; total: number };
  /** Solo con el plan acordado: cuándo y dónde se evalúa. */
  evaluacion: { fecha: string | null; fin: string | null; lugar: string | null; horario: string | null; modalidad: string | null } | null;
  /** Inicio del evaluador: ya se le envió un recordatorio al candidato en las últimas horas. */
  recordadoHoy?: boolean;
  /** Solo en GET /inicio/ruta: cada etapa con su estado y motivo para el candidato. */
  ruta?: EtapaRuta[];
}

/**
 * Pestaña Inicio: "qué me toca hoy" para cada rol, en una sola llamada.
 * Junta los datos de todos los expedientes del usuario por lote (nunca uno
 * por uno) y aplica el motor de turno.
 */
@Injectable()
export class InicioService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditLogsService,
  ) {}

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
        .select('id, estandar_id, estandar_codigo, estandar_nombre, status, motivo_rechazo, submitted_at, created_at')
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
    const expedientes = await this.conTurno(procesos.filter((p) => !CERRADOS.includes(p.status) && !suspendido(p)), user);
    // Para no ofrecer "Recordarle" a quien ya se le recordó hoy.
    const recordados = await this.recordadosRecientes(expedientes.map((e) => e.id));
    for (const e of expedientes) e.recordadoHoy = recordados.has(e.id);

    // Evaluaciones acordadas de hoy a DIAS_AGENDA días.
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const limite = new Date(hoy); limite.setDate(limite.getDate() + DIAS_AGENDA);
    const agenda = expedientes
      .filter((e) => e.evaluacion?.fecha)
      .filter((e) => { const f = new Date(e.evaluacion!.fecha!); return f >= hoy && f < limite; })
      .sort((a, b) => a.evaluacion!.fecha!.localeCompare(b.evaluacion!.fecha!))
      .map((e) => ({ process_id: e.id, folio: e.folio, candidato: e.candidato, estandar: e.estandar?.codigo ?? null, ...e.evaluacion! }));

    const docs = documentos ?? [];
    const credenciales = (await this.credencialesDe([user.id])).get(user.id) ?? [];
    await this.avisarVencimientos(credenciales, user.id, (user as JwtUser & { full_name?: string }).full_name ?? null);
    const porId = new Map(procesos.map((p) => [p.id as string, p]));
    const alertas = credenciales.filter(necesitaAviso).map((c) => {
      // A quién afecta: la general, a todos; la de un estándar, a los de ese estándar.
      const afectados = expedientes.filter((e) => c.tipo === 'EVALUATOR_CREDENTIAL' || porId.get(e.id)?.estandar_id === c.estandar_id);
      const despues = c.expires_at
        ? afectados.filter((e) => e.evaluacion?.fecha && e.evaluacion.fecha.slice(0, 10) > c.expires_at!.slice(0, 10))
        : [];
      return { ...c, afectados: afectados.length, evaluacionesDespues: despues.map((e) => ({ process_id: e.id, candidato: e.candidato ?? e.folio, fecha: e.evaluacion!.fecha })) };
    });
    return {
      rol: 'EVALUADOR' as const,
      expedientes,
      agenda,
      credenciales: alertas,
      documentos: {
        // Igual que el resto del sistema: tipos requeridos sin un documento validado.
        pendientes: tiposPendientes(docs as { type: string; status: string }[]).length,
        rechazados: docs.filter((d) => d.status === 'rejected').length,
      },
    };
  }

  private async inicioAdmin(user: JwtUser) {
    const [procesos, { data: fichas }, { data: docsEvaluador }, { data: cotizaciones }, { data: actividad }, auditoria] = await Promise.all([
      this.procesos((q) => q.in('status', ABIERTOS)).then((ps) => ps.filter((p) => !suspendido(p))),
      this.supabase.admin.from('fichas_registro')
        .select('id, estandar_codigo, submitted_at, created_at, users!user_id ( full_name )')
        .eq('status', 'enviada').order('created_at', { ascending: true }),
      this.supabase.admin.from('evaluator_documents')
        .select('user_id, created_at:uploaded_at').eq('status', 'pending').order('uploaded_at', { ascending: true }),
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
      filaBandeja('ratificaciones', 'Juicios por ratificar o reponer', porEtapa('RATIFICACION_DICTAMEN').map(casoExp), 'dictamen'),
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
  //  CARGA DE EVALUADORES (administración)
  // ════════════════════════════════════════════════════════════════════════

  /**
   * Para repartir mejor: cuánto trabajo tiene cada evaluador hoy, qué le toca,
   * qué evidencias tiene sin revisar y si sus acreditaciones siguen vigentes.
   */
  async cargaEvaluadores(user: JwtUser) {
    requireAdmin(user);
    const [{ filas: evaluadores }, procesos] = await Promise.all([
      leerTodo<Fila>(() => this.supabase.admin.from('users')
        .select('id, full_name, email, is_active').eq('role', 'EVALUADOR').order('full_name').order('id')),
      this.procesos((q) => q.in('status', ABIERTOS)),
    ]);
    const ids = evaluadores.map((e) => e.id as string);
    const conEvaluador = procesos.filter((p) => p.evaluator_id);
    const [expedientes, evidencias, credenciales] = await Promise.all([
      this.conTurno(conEvaluador, user),
      this.enLotes('evidences', 'process_id, uploaded_by', conEvaluador.map((p) => p.id), 'process_id', (q) => q.eq('status', 'pendiente')),
      this.credencialesDe(ids),
    ]);
    const evaluadorDe = new Map(conEvaluador.map((p) => [p.id as string, p.evaluator_id as string]));
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const limite = new Date(hoy); limite.setDate(limite.getDate() + DIAS_AGENDA);

    const filas = evaluadores.map((ev) => {
      const mios = expedientes.filter((e) => evaluadorDe.get(e.id) === ev.id && e.turno.estado === 'en_curso');
      const creds = credenciales.get(ev.id) ?? [];
      const general = creds.find((c) => c.tipo === 'EVALUATOR_CREDENTIAL') ?? null;
      const estandares = creds.filter((c) => c.tipo === 'STANDARD' && ['vigente', 'por_vencer'].includes(c.estado));
      const atencion = creds.filter(necesitaAviso).sort((a, b) => (a.dias ?? 0) - (b.dias ?? 0));
      return {
        id: ev.id,
        nombre: ev.full_name ?? ev.email,
        correo: ev.email,
        activo: !!ev.is_active,
        activos: mios.length,
        leToca: mios.filter((e) => e.turno.pasos.some((p) => p.actor === 'EVALUADOR')).length,
        esperandoCandidato: mios.filter((e) => e.turno.pasos.length && e.turno.pasos.every((p) => p.actor === 'CANDIDATO')).length,
        evidenciasPorRevisar: evidencias.filter((x) => evaluadorDe.get(x.process_id) === ev.id && x.uploaded_by !== ev.id).length,
        evaluacionesSemana: mios.filter((e) => { const f = e.evaluacion?.fecha ? new Date(e.evaluacion.fecha) : null; return f && f >= hoy && f < limite; }).length,
        porFase: FASES.map((f) => ({ id: f.id, total: mios.filter((e) => e.fase?.id === f.id).length })),
        estandares: estandares.map((c) => c.codigo ?? c.nombre),
        credencialGeneral: general ? { estado: general.estado, expires_at: general.expires_at, dias: general.dias } : null,
        atencion: atencion.map((c) => ({ nombre: c.nombre, estado: c.estado, expires_at: c.expires_at, dias: c.dias })),
      };
    });

    // Avisos de vencimiento que nadie ha visto todavía (una sola vez por acreditación y fecha).
    for (const ev of evaluadores) await this.avisarVencimientos(credenciales.get(ev.id) ?? [], ev.id, ev.full_name ?? null);

    const activas = filas.filter((f) => f.activo);
    const promedio = activas.length ? activas.reduce((n, f) => n + f.activos, 0) / activas.length : 0;
    return {
      evaluadores: filas.sort((a, b) => Number(b.activo) - Number(a.activo) || b.activos - a.activos || a.nombre.localeCompare(b.nombre)),
      sinEvaluador: procesos.length - conEvaluador.length,
      promedio: Math.round(promedio * 10) / 10,
    };
  }

  /** Acreditaciones de cada usuario: solo la vigente más reciente por tipo/estándar. */
  private async credencialesDe(userIds: string[]): Promise<Map<string, CredencialInicio[]>> {
    const filas = await this.enLotes('certifications', 'id, user_id, type, code, name, status, expires_at, estandar_id', userIds, 'user_id');
    const todas = vigentesPorClave(filas.map(clasificarCredencial));
    const porUsuario = new Map<string, CredencialInicio[]>();
    for (const c of todas) porUsuario.set(c.user_id, [...(porUsuario.get(c.user_id) ?? []), c]);
    return porUsuario;
  }

  /**
   * Avisa al evaluador y a la administración que una acreditación está por
   * vencer o venció. Sin tareas programadas: se revisa cuando alguien abre su
   * Inicio o la carga de evaluadores, y cada aviso se crea una sola vez.
   */
  private async avisarVencimientos(creds: CredencialInicio[], evaluadorId: string, nombre: string | null) {
    for (const c of creds.filter(necesitaAviso)) {
      const clave = `credencial:${c.id}:${c.estado}:${c.expires_at ?? ''}`;
      try {
        const { data: previos } = await this.supabase.admin.from('notifications')
          .select('target_role, target_user_id').eq('type', 'CREDENCIAL').eq('payload->>clave', clave);
        const yaEvaluador = (previos ?? []).some((n) => n.target_user_id === evaluadorId);
        const yaAdmin = (previos ?? []).some((n) => n.target_role === 'ADMIN');
        const cuando = c.dias === null ? '' : c.dias < 0 ? `venció hace ${-c.dias} ${-c.dias === 1 ? 'día' : 'días'}` : c.dias === 0 ? 'vence hoy' : `vence en ${c.dias} ${c.dias === 1 ? 'día' : 'días'}`;
        const vencida = c.estado === 'vencida';
        if (!yaEvaluador) {
          await this.notifications.notifyUser(evaluadorId, {
            type: 'CREDENCIAL',
            title: vencida ? 'Tu acreditación venció' : 'Tu acreditación está por vencer',
            message: `${c.nombre} ${cuando || (vencida ? 'está vencida' : '')}. ${vencida ? 'Mientras no se renueve no se te pueden asignar candidatos de ese estándar.' : 'Renuévala a tiempo para no detener a tus candidatos.'}`,
            payload: { clave, tab: 'perfil' },
          });
        }
        if (!yaAdmin) {
          if (!nombre) {
            const { data: u } = await this.supabase.admin.from('users').select('full_name').eq('id', evaluadorId).maybeSingle();
            nombre = u?.full_name ?? null;
          }
          await this.notifications.notifyAdmins({
            type: 'CREDENCIAL',
            title: vencida ? 'Acreditación de evaluador vencida' : 'Acreditación de evaluador por vencer',
            message: `${nombre ?? 'Un evaluador'}: ${c.nombre} ${cuando}.`,
            payload: { clave, user_id: evaluadorId, full_name: nombre },
          });
        }
      } catch {
        // Un aviso que no se pudo crear no debe tumbar el Inicio.
      }
    }
  }

  // ════════════════════════════════════════════════════════════════════════
  //  PARTICIPANTES DE UN GRUPO
  // ════════════════════════════════════════════════════════════════════════

  /**
   * Expedientes de un grupo con su turno (etapa, a quién le toca, desde
   * cuándo), para la pestaña Participantes. La administración ve todos; el
   * evaluador, solo los suyos.
   */
  async participantesDeGrupo(user: JwtUser, groupId: string) {
    const esAdmin = ADMIN_ROLES.includes(user.role);
    if (!esAdmin && user.role !== 'EVALUADOR') throw new ForbiddenException('No tienes acceso a este grupo.');
    const { data: grupo } = await this.supabase.admin.from('groups').select('id, evaluator_id').eq('id', groupId).maybeSingle();
    if (!grupo) throw new NotFoundException('Grupo no encontrado.');

    const procesos = await this.procesos((q) => {
      const enGrupo = q.eq('group_id', groupId);
      return esAdmin ? enGrupo : enGrupo.eq('evaluator_id', user.id);
    });
    if (!esAdmin && !procesos.length && grupo.evaluator_id !== user.id) {
      throw new ForbiddenException('Solo ves los grupos donde eres evaluador.');
    }
    // Con la ruta: la pestaña Avance pinta el estado de cada etapa.
    const expedientes = await this.conTurno(procesos, user, true);
    const recordados = await this.recordadosRecientes(expedientes.map((e) => e.id));
    for (const e of expedientes) e.recordadoHoy = recordados.has(e.id);
    return expedientes;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  RUTA DE UN EXPEDIENTE (vista del candidato)
  // ════════════════════════════════════════════════════════════════════════

  /**
   * Etapas del expediente con su estado para el candidato y, si están
   * cerradas o no le tocan, el motivo. Lo ven el candidato dueño, su
   * evaluador y la administración.
   */
  async ruta(user: JwtUser, processId: string) {
    const [p] = await this.procesos((q) => q.eq('id', processId));
    if (!p) throw new NotFoundException('Expediente no encontrado.');
    const puede = ADMIN_ROLES.includes(user.role)
      || (user.role === 'EVALUADOR' && p.evaluator_id === user.id)
      || (user.role === 'CANDIDATO' && p.participants?.user_id === user.id);
    if (!puede) throw new ForbiddenException('No tienes acceso a este expediente.');
    const [exp] = await this.conTurno([p], { ...user, role: 'CANDIDATO' }, true);
    return { turno: exp.turno, ruta: exp.ruta ?? [] };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  RECORDARLE AL CANDIDATO
  // ════════════════════════════════════════════════════════════════════════

  /**
   * El evaluador asignado (o la administración) le recuerda al candidato lo
   * que le toca, con las palabras del motor de turno. Uno cada
   * HORAS_ENTRE_RECORDATORIOS por expediente, para no saturarlo.
   */
  async recordar(user: JwtUser, processId: string) {
    const [p] = await this.procesos((q) => q.eq('id', processId));
    if (!p) throw new NotFoundException('Expediente no encontrado.');
    const puede = ADMIN_ROLES.includes(user.role) || (user.role === 'EVALUADOR' && p.evaluator_id === user.id);
    if (!puede) throw new ForbiddenException('Solo el evaluador asignado o la administración pueden enviar recordatorios.');
    if (CERRADOS.includes(p.status)) throw new ConflictException('Este expediente ya está cerrado.');

    // Modo grupo: el recordatorio va a todo el grupo; a cada quien, lo que le toca a él.
    if (p.group_id) {
      const integrantes = (await this.procesos((q) => q.eq('group_id', p.group_id)))
        .filter((x) => !CERRADOS.includes(x.status) && !suspendido(x));
      let enviados = 0;
      for (const x of integrantes) {
        try { await this.recordarUno(user, x); enviados++; } catch { /* sin pendiente, sin cuenta o ya recordado hoy */ }
      }
      const resto = integrantes.length - enviados;
      if (!enviados) throw new ConflictException('A nadie del grupo le toca algo ahora, o ya se les recordó en las últimas horas.');
      return { message: `Recordatorio enviado a ${enviados} de ${integrantes.length} del grupo ${p.groups?.name ?? ''}`.trim() + (resto ? ` (${resto} sin pendiente o ya recordados hoy).` : '.') };
    }
    if (suspendido(p)) throw new ConflictException('La inscripción de este candidato está suspendida.');
    return this.recordarUno(user, p);
  }

  /** Recordatorio a un candidato con lo que le toca, según el motor de turno. */
  private async recordarUno(user: JwtUser, p: Fila) {
    const processId = p.id as string;
    // El turno visto desde el candidato: lo que le toca a él.
    const [exp] = await this.conTurno([p], { ...user, role: 'CANDIDATO' });
    if (!exp?.misPasos.length) {
      const otro = exp?.turno.pasos[0]?.actor;
      throw new ConflictException(otro === 'EVALUADOR'
        ? 'Ahora no le toca nada al candidato: el siguiente paso es tuyo.'
        : 'Ahora no le toca nada al candidato: el expediente espera a la administración.');
    }
    const { data: participante } = await this.supabase.admin.from('participants').select('user_id').eq('id', p.participant_id).maybeSingle();
    if (!participante?.user_id) throw new ConflictException('El candidato no tiene una cuenta donde recibir avisos.');

    if ((await this.recordadosRecientes([processId])).has(processId)) {
      throw new ConflictException(`Ya se le envió un recordatorio en las últimas ${HORAS_ENTRE_RECORDATORIOS} horas. Inténtalo mañana.`);
    }

    const pendientes = exp.misPasos.map((x) => x.accion);
    await this.notifications.notifyUser(participante.user_id, {
      type: 'RECORDATORIO',
      title: 'Tu evaluador te recuerda un pendiente',
      message: `${exp.estandar?.codigo ? exp.estandar.codigo + ' · ' : ''}${pendientes.join('; ')}.`,
      payload: { process_id: processId, etapa: exp.misPasos[0].etapa, enviado_por: user.id },
    });
    await this.audit.log({
      user_id: user.id, action: 'RECORDATORIO_ENVIADO', entity: 'certification_processes', entityid: processId,
      metadata: { pendientes },
    });
    return { message: `Recordatorio enviado a ${exp.candidato ?? 'el candidato'}: «${pendientes[0]}».` };
  }

  /** Expedientes a cuyo candidato ya se le envió un recordatorio en las últimas horas. */
  private async recordadosRecientes(processIds: string[]): Promise<Set<string>> {
    if (!processIds.length) return new Set();
    const desde = Date.now() - HORAS_ENTRE_RECORDATORIOS * 3_600_000;
    const { filas } = await leerTodo<Fila>(() => this.supabase.admin.from('notifications')
      .select('payload, created_at').eq('type', 'RECORDATORIO').order('created_at', { ascending: false }), 2000);
    const ids = new Set(processIds);
    return new Set(filas
      .filter((n) => ids.has(n.payload?.process_id) && new Date(n.created_at).getTime() >= desde)
      .map((n) => n.payload.process_id as string));
  }

  // ════════════════════════════════════════════════════════════════════════
  //  DATOS POR LOTE + MOTOR DE TURNO
  // ════════════════════════════════════════════════════════════════════════

  private async procesos(filtro: (q: any) => any): Promise<Fila[]> {
    const { filas } = await leerTodo(() => filtro(this.supabase.admin.from('certification_processes')
      .select('*, estandares ( codigo, nombre ), groups ( * ), participants ( full_name, email, user_id ), users:evaluator_id ( full_name )'))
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

  private async conTurno(procesos: Fila[], user: JwtUser, conRuta = false): Promise<ExpedienteInicio[]> {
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
          candidate_access: ALWAYS_VISIBLE_STAGES.includes(s.stage_code)
            || accesoEtapa(s.stage_code, !!p.group_id, p.groups?.etapas_visibles ?? [], s.metadata?.candidate_enabled === true),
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
          conforme: presentacion?.participant_accepted ?? null,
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
        email: p.participants?.email ?? null,
        inscripcion: p.inscripcion_estado ?? 'activa',
        suspendidoMotivo: p.suspendido_motivo ?? null,
        turno,
        etapaNombre: turno.etapaActual ? NOMBRE_ETAPA[turno.etapaActual] ?? turno.etapaActual : null,
        ...(conRuta ? { ruta: rutaDelCandidato(propias, turno) } : {}),
        misPasos: pasosDe(user.role, turno),
        fase: faseDe(turno.etapaActual),
        avance: { hechas: propias.filter((s) => s.status === 'completed').length, total: propias.length },
        // QA-0184: con juicio emitido la evaluación ya ocurrió; no se anuncia como próxima.
        evaluacion: acordado && !datos.juicio ? {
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
