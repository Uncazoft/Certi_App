import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { CertificationProcessService, JwtUser, ALWAYS_VISIBLE_STAGES } from './certification-process.service';
import { AcceptRightsDto } from './dto/accept-rights.dto';
import { SaveDiagnosticDto } from './dto/save-diagnostic.dto';
import { StartDiagnosticDto } from './dto/start-diagnostic.dto';
import { SubmitDiagnosticAnswersDto } from './dto/submit-diagnostic-answers.dto';
import { SignCommitmentDto } from './dto/sign-commitment.dto';
import { SavePlanDto } from './dto/save-plan.dto';
import { ReviewPlanDto } from './dto/review-plan.dto';
import { CompleteGenericStageDto } from './dto/complete-generic-stage.dto';
import { BulkReactivosDto } from './dto/bulk-reactivos.dto';
import { CloseCedulaDto } from './dto/close-cedula.dto';
import { EmitJudgmentDto } from './dto/emit-judgment.dto';
import { PresentResultsDto } from './dto/present-results.dto';
import { SubmitSurveyDto } from './dto/submit-survey.dto';
import { RespondResultsDto } from './dto/respond-results.dto';
import { RespondPlanDto } from './dto/respond-plan.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { CorrectSurveyDto } from './dto/correct-survey.dto';
import { PaperSignatureDto } from './dto/paper-signature.dto';
import { CorregirReactivoDto, FirmaCandidatoDto, RespuestasBateriaDto } from './dto/precalificacion.dto';
import { ReactivoRespuestaDto } from './dto/bulk-reactivos.dto';
import { aplicarCorreccion, calcularAciertos, calcularJuicio, criterioDe, DocumentoFirmado, errorFechasPlan, errorFirmaEncuesta, errorJuicioAntesDeEvaluacion, esFirmaDibujada, FirmaCandidato, PreguntaBateria } from './process-rules';
import { DERECHOS_DOCUMENTO, DERECHOS_VERSION } from './derechos';
import { ADMIN_ROLES } from '../common/roles';


export interface CedulaReactivo {
  reactivo_id: string;
  codigo: string;
  criterio: string;
  descripcion: string;
  peso: number;
  es_actitud_valor: boolean;
  instrumento: string;
  tipo: string;
  respuesta: boolean | null;
  observaciones: string | null;
  modalidad: string | null;
  puntaje: number;
}

/**
 * Resultado del Instrumento de Evaluación calculado con las reglas del IEC:
 *  - Reactivo regular: suma su peso si se cumple (SÍ), 0 si no.
 *  - Actitud/Hábito/Valor: 0 si se cumple; si NO se cumple RESTA su peso.
 *  - COMPETENTE = puntaje ≥ mínimo del EC  Y  al menos un reactivo cumplido
 *    por cada criterio de evaluación (cobertura completa).
 */
export interface CedulaCalculada {
  puntaje_maximo: number;
  puntaje_minimo: number | null;
  puntaje_obtenido: number;
  penalizacion_ahv: number;
  reactivos_total: number;
  reactivos_contestados: number;
  reactivos_cumplidos: number;
  criterios_total: number;
  criterios_cubiertos: number;
  criterios_sin_cubrir: string[];
  completo: boolean;
  juicio_sugerido: 'competente' | 'aun_no_competente' | null;
  areas_oportunidad: { codigo: string; criterio: string; descripcion: string; retroalimentacion: string }[];
  reactivos: CedulaReactivo[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Llaves de `diagnostics.data` que escribe el candidato/sistema y el evaluador no puede sobrescribir. */
const PROTECTED_DIAGNOSTIC_KEYS = [
  'modality', 'answers', 'auto_score', 'max_auto_score', 'candidate_signature', 'firma_candidato_carta', 'firma_papel', 'submitted_at',
];

const PROCESS_SURVEY_CODE = 'ENCUESTA_PROCESO_CERTIFICACION';

/** Fecha de hoy (YYYY-MM-DD) en la zona horaria de la ECE. */
function hoyMexico(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
}

/** De dónde firmó el candidato (se guarda junto a cada firma como respaldo). */
export interface OrigenFirma { ip?: string | null; dispositivo?: string | null }

function firmaDe(trazo: string, origen: OrigenFirma): FirmaCandidato {
  return { trazo, firmado_at: new Date().toISOString(), ip: origen.ip ?? null, dispositivo: origen.dispositivo?.slice(0, 300) ?? null };
}

/** El plan que guarda el evaluador nunca lleva la firma del candidato: si lo cambia, el candidato lo vuelve a firmar. */
function sinFirmaCandidato(criteria: Record<string, unknown> | undefined): Record<string, unknown> {
  // cambios_solicitados tampoco: lo escribe solo el candidato al pedir cambios.
  const { firma_candidato: _f, cambios_solicitados: _c, ...resto } = criteria ?? {};
  return resto;
}

/** Quita la firma del candidato de la carta de diagnóstico. */
function sinFirmaCarta(data: Record<string, unknown> | undefined): Record<string, unknown> {
  const { firma_candidato_carta: _f, ...resto } = data ?? {};
  return resto;
}

/** Evidencias que no cuentan para cerrar la recopilación (etapa 5). */
export const NO_PRODUCTO = ['diagnostico', 'documento_firmado'];

@Injectable()
export class StagesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly processes: CertificationProcessService,
    private readonly notifications: NotificationsService,
  ) {}

  // ════════════════════════════════════════════════════════════════════════
  //  Helper genérico de etapa — todas las acciones pasan por aquí para que
  //  el rastro (quién / cuándo / antes / después) quede siempre en
  //  certification_process_stages + audit_logs, nunca solo en un jsonb.
  // ════════════════════════════════════════════════════════════════════════

  private async getStageRow(processId: string, stageCode: string) {
    const { data, error } = await this.supabase.admin
      .from('certification_process_stages')
      .select('*')
      .eq('process_id', processId)
      .eq('stage_code', stageCode)
      .single();
    if (error || !data) throw new NotFoundException(`Etapa "${stageCode}" no encontrada para este proceso.`);
    return data;
  }

  /** Igual que markStage pero no falla si el proceso no tiene esa etapa (etapas fusionadas/desactivadas). */
  private async markStageIfPresent(
    processId: string,
    stageCode: string,
    status: 'in_progress' | 'completed' | 'skipped',
    user: JwtUser,
    notes?: string,
    metadata?: Record<string, unknown>,
  ) {
    const { data } = await this.supabase.admin
      .from('certification_process_stages').select('id')
      .eq('process_id', processId).eq('stage_code', stageCode).maybeSingle();
    if (!data) return null;
    return this.markStage(processId, stageCode, status, user, notes, metadata);
  }

  async markStage(
    processId: string,
    stageCode: string,
    status: 'in_progress' | 'completed' | 'skipped',
    user: JwtUser,
    notes?: string,
    metadata?: Record<string, unknown>,
  ) {
    const stage = await this.getStageRow(processId, stageCode);
    if (stage.status === 'completed' && !ADMIN_ROLES.includes(user.role)) {
      throw new ConflictException('Esta etapa ya está completada. Solo un administrador puede reabrirla.');
    }
    const now = new Date().toISOString();
    const update: Record<string, unknown> = { status };
    if (!stage.started_at) update.started_at = now;
    if (status === 'completed') {
      update.completed_at = now;
      update.completed_by = user.id;
    }
    if (notes !== undefined) update.notes = notes;
    // Fusiona en vez de reemplazar — así no se pierden llaves que ya
    // traía la etapa (ej. candidate_enabled) cuando otra acción guarda
    // metadata propia (ej. { submitted: true }).
    if (metadata !== undefined) update.metadata = { ...(stage.metadata ?? {}), ...metadata };

    const { data, error } = await this.supabase.admin
      .from('certification_process_stages')
      .update(update)
      .eq('id', stage.id)
      .select('*')
      .single();
    if (error || !data) throw new ConflictException('No se pudo actualizar la etapa.');

    await this.auditLogs.log({
      user_id: user.id,
      action: `STAGE_${status.toUpperCase()}`,
      entity: 'certification_process_stages',
      entityid: stage.id,
      old_data: { status: stage.status },
      metadata: { stage_code: stageCode, status, process_id: processId },
    });
    return data;
  }

  /**
   * El evaluador (o admin) decide qué etapas puede ver el candidato — este
   * reemplaza el badge "pending/completed" en la vista del evaluador: en
   * vez de solo informar el avance, controla si el candidato la ve o no.
   * El candidato nunca puede tocar esto (getOne ya filtra por este flag).
   */
  async setStageCandidateAccess(processId: string, stageCode: string, enabled: boolean, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    if (ALWAYS_VISIBLE_STAGES.includes(stageCode) && !enabled) {
      throw new ConflictException('"Derechos y obligaciones" siempre está visible para el candidato.');
    }

    const { data: grupo } = process.group_id
      ? await this.supabase.admin.from('groups').select('*').eq('id', process.group_id).maybeSingle()
      : { data: null };
    // Modo grupo: la etapa se abre o se cierra para todo el grupo, sin excepciones individuales.
    if (grupo) return this.setStageVisibleForGroup(grupo, stageCode, enabled, user);

    const stage = await this.getStageRow(processId, stageCode);
    const { data, error } = await this.supabase.admin
      .from('certification_process_stages')
      .update({ metadata: { ...(stage.metadata ?? {}), candidate_enabled: enabled } })
      .eq('id', stage.id)
      .select('*')
      .single();
    if (error || !data) throw new ConflictException('No se pudo actualizar la etapa.');
    if (enabled) await this.notifyCandidate(process, 'Nueva etapa disponible', 'Tu evaluador liberó una nueva etapa de tu proceso de certificación.');
    return data;
  }

  /**
   * Muestra u oculta una etapa para todo el grupo de una vez. Se guarda una
   * sola vez en el grupo y la leen todos sus integrantes, incluidos los que
   * entren después. Al ocultarla se quitan también los permisos individuales
   * de esa etapa en el grupo: la decisión del grupo manda.
   */
  private async setStageVisibleForGroup(grupo: Record<string, any>, stageCode: string, enabled: boolean, user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role) && grupo.evaluator_id !== user.id) {
      throw new ForbiddenException('Solo el evaluador del grupo o la administración cambian lo que ve todo el grupo.');
    }
    const actuales: string[] = grupo.etapas_visibles ?? [];
    const yaEstaba = actuales.includes(stageCode);
    const { data: integrantes } = await this.supabase.admin.from('certification_processes')
      .select('*').eq('group_id', grupo.id).not('status', 'in', '(CANCELADO,CIERRE)');
    const abiertos = (integrantes ?? []) as Record<string, any>[];

    if (enabled !== yaEstaba) {
      const nuevas = enabled ? [...actuales, stageCode] : actuales.filter((c) => c !== stageCode);
      const { error } = await this.supabase.admin.from('groups').update({ etapas_visibles: nuevas }).eq('id', grupo.id);
      if (error) throw new ConflictException('No se pudo cambiar la visibilidad del grupo: ' + error.message);
      await this.auditLogs.log({
        user_id: user.id, action: 'ETAPA_VISIBILIDAD_GRUPO', entity: 'groups', entityid: grupo.id,
        metadata: { stage_code: stageCode, visible: enabled, integrantes: abiertos.length },
      });
      if (enabled) {
        for (const p of abiertos.filter((x) => x.inscripcion_estado !== 'suspendida')) {
          await this.notifyCandidate(p as { id: string; participant_id: string }, 'Nueva etapa disponible', 'Tu evaluador liberó una nueva etapa de tu proceso de certificación.');
        }
      }
    }
    return { alcance: 'grupo', grupo: grupo.name, visible: enabled, integrantes: abiertos.length };
  }

  /**
   * Uso interno: libera una etapa al candidato cuando le toca actuar en ella
   * (no depende del evaluador). En modo grupo se abre para todo el grupo.
   */
  async enableStageForCandidate(processId: string, stageCode: string) {
    const { data: proc } = await this.supabase.admin.from('certification_processes').select('group_id, groups ( * )').eq('id', processId).maybeSingle<Record<string, any>>();
    if (proc?.group_id && proc.groups) {
      const actuales: string[] = proc.groups.etapas_visibles ?? [];
      if (!actuales.includes(stageCode)) {
        await this.supabase.admin.from('groups').update({ etapas_visibles: [...actuales, stageCode] }).eq('id', proc.group_id);
      }
      return;
    }
    const { data: stage } = await this.supabase.admin
      .from('certification_process_stages').select('id, metadata')
      .eq('process_id', processId).eq('stage_code', stageCode).maybeSingle();
    if (!stage) return;
    await this.supabase.admin.from('certification_process_stages')
      .update({ metadata: { ...(stage.metadata ?? {}), candidate_enabled: true } })
      .eq('id', stage.id);
  }

  /** IEC, instrucción 2: el instrumento se aplica con base en el plan acordado. */
  private async assertPlanAcordado(processId: string) {
    const { data: plan } = await this.supabase.admin
      .from('evaluation_plans').select('status').eq('process_id', processId).maybeSingle();
    if (plan?.status !== 'aprobado') {
      throw new ConflictException('El instrumento se aplica cuando el candidato acepta el plan de evaluación.');
    }
  }

  /**
   * El instrumento se califica en Emisión de juicio, sin depender de las
   * evidencias. Emitida la pre-calificación (o el juicio) ya no se edita
   * directo: los cambios van como corrección con motivo.
   */
  private async assertEvaluacionAbierta(processId: string) {
    const [{ data: juicio }, { data: precal }] = await Promise.all([
      this.supabase.admin.from('process_judgments').select('process_id').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('process_precalificaciones').select('id').eq('process_id', processId).maybeSingle(),
    ]);
    if (juicio) throw new ConflictException('El juicio ya se emitió; la evaluación ya no se puede modificar.');
    if (precal) throw new ConflictException('La pre-calificación ya se emitió; corrige el reactivo indicando el motivo.');
  }

  /** Aviso al evaluador; con `etapa`, el botón del aviso abre el expediente justo ahí. */
  private async notifyEvaluator(process: { id: string; evaluator_id: string }, title: string, message: string, etapa?: string) {
    await this.notifications.notifyUser(process.evaluator_id, { type: 'PROCESO', title, message, payload: { process_id: process.id, ...(etapa ? { etapa } : {}) } });
  }

  private async notifyCandidate(process: { id: string; participant_id: string }, title: string, message: string) {
    const { data: participant } = await this.supabase.admin
      .from('participants').select('user_id').eq('id', process.participant_id).maybeSingle();
    if (participant?.user_id) {
      await this.notifications.notifyUser(participant.user_id, { type: 'PROCESO', title, message, payload: { process_id: process.id } });
    }
  }

  private requireEvaluatorOrAdmin(process: { evaluator_id: string }, user: JwtUser) {
    if (ADMIN_ROLES.includes(user.role)) return;
    if (user.role === 'EVALUADOR' && process.evaluator_id === user.id) return;
    throw new ForbiddenException('Solo el evaluador asignado (o un administrador) puede realizar esta acción.');
  }

  private async requireCandidateOwner(process: { participant_id: string }, user: JwtUser) {
    if (ADMIN_ROLES.includes(user.role)) return;
    if (user.role !== 'CANDIDATO') {
      throw new ForbiddenException('Solo el candidato dueño del expediente puede realizar esta acción.');
    }
    const { data: participant } = await this.supabase.admin
      .from('participants').select('user_id').eq('id', process.participant_id).single();
    if (!participant || participant.user_id !== user.id) {
      throw new ForbiddenException('No puedes actuar sobre el expediente de otro candidato.');
    }
  }

  /**
   * "Registro de firma en la app o escaneo de documento firmado": cuando el
   * formato se firma en papel, el evaluador sube el escaneo y deja constancia.
   * Las mismas reglas de orden aplican que para la firma en la app.
   */
  async registerPaperSignature(processId: string, dto: PaperSignatureDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    const { data: evidencia } = await this.supabase.admin
      .from('evidences').select('id, evidence_type, process_id').eq('id', dto.evidence_id).maybeSingle();
    if (evidencia?.process_id !== processId || evidencia.evidence_type !== 'documento_firmado') {
      throw new ConflictException('Sube primero el escaneo del documento firmado.');
    }
    // Lo subió el propio evaluador: no queda pendiente de revisión.
    await this.supabase.admin.from('evidences').update({ status: 'validada' }).eq('id', dto.evidence_id);
    const now = new Date().toISOString();
    const leer = (tabla: string, columnas: string) =>
      this.supabase.admin.from(tabla).select(columnas).eq('process_id', processId).maybeSingle();
    const respaldo = `Firmado en papel. Escaneo: evidencia ${dto.evidence_id}.`;
    const { data: derechos } = await leer('process_rights_obligations', 'accepted') as { data: { accepted: boolean } | null };

    if (dto.documento === 'derechos') {
      if (derechos?.accepted) throw new ConflictException('Los derechos y obligaciones ya están aceptados.');
      const { error } = await this.supabase.admin.from('process_rights_obligations').upsert({
        process_id: processId, accepted: true, content: { firma_papel: dto.evidence_id, version: DERECHOS_VERSION }, accepted_at: now, accepted_by: user.id,
      }, { onConflict: 'process_id' });
      if (error) throw new ConflictException(error.message);
      await this.markStage(processId, 'DERECHOS_OBLIGACIONES', 'completed', user, respaldo);
    } else if (dto.documento === 'diagnostico') {
      // Presencial sin acceso a la app: el examen firmado en papel respalda la firma del candidato.
      const diagnostico = await this.getDiagnosticRaw(processId);
      if (diagnostico?.data?.['modality'] !== 'presencial') throw new ConflictException('Solo el diagnóstico presencial se firma en papel.');
      if (diagnostico.result) throw new ConflictException('El diagnóstico ya concluyó.');
      const { error } = await this.supabase.admin.from('diagnostics').upsert({
        process_id: processId, data: { ...diagnostico.data, firma_papel: dto.evidence_id },
      }, { onConflict: 'process_id' });
      if (error) throw new ConflictException(error.message);
    } else if (dto.documento === 'carta') {
      const { data: carta } = await leer('commitment_letters', 'signed') as { data: { signed: boolean } | null };
      if (carta?.signed) throw new ConflictException('La carta ya está firmada.');
      if (!derechos?.accepted) throw new ConflictException('Registra primero los derechos y obligaciones.');
      const { data: diagnostico } = await leer('diagnostics', 'result, data') as { data: { result: string | null; data: Record<string, unknown> } | null };
      if (!diagnostico?.result) throw new ConflictException('La carta se firma después de concluir el diagnóstico.');
      if (diagnostico.data?.['decision'] === 'curso_taller') throw new ConflictException('El candidato decidió tomar un curso-taller; actualiza esa decisión primero.');
      const { error } = await this.supabase.admin.from('commitment_letters').upsert({
        process_id: processId, content: respaldo, signed: true, signed_at: now, signature_path: null, signed_by: user.id,
      }, { onConflict: 'process_id' });
      if (error) throw new ConflictException(error.message);
      await this.markStage(processId, 'CARTA_COMPROMISO', 'completed', user, respaldo);
    } else {
      const { data: plan } = await leer('evaluation_plans', 'status, criteria') as { data: { status: string; criteria: Record<string, unknown> } | null };
      if (plan?.status !== 'propuesto') throw new ConflictException('Primero envía el plan de evaluación.');
      const { error } = await this.supabase.admin.from('evaluation_plans')
        .update({ status: 'aprobado', approved_at: now, approved_by: user.id, criteria: { ...plan.criteria, firma_papel: dto.evidence_id } })
        .eq('process_id', processId);
      if (error) throw new ConflictException(error.message);
      await this.markStageIfPresent(processId, 'PLAN_EVALUACION', 'completed', user);
      await this.markStage(processId, 'PREPARACION_EVALUACION', 'completed', user, respaldo);
      if (['PREPARACION', 'DIAGNOSTICO'].includes(process.status)) {
        await this.processes.advanceStatus(processId, 'EVALUACION', user);
      }
      await this.enableStageForCandidate(processId, 'RECOPILACION_EVIDENCIAS');
    }
    await this.auditLogs.log({
      user_id: user.id, action: 'PAPER_SIGNATURE_REGISTERED', entity: 'certification_processes', entityid: processId,
      metadata: { documento: dto.documento, evidence_id: dto.evidence_id },
    });
    return { ok: true };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  1) RECIBO DE DERECHOS Y OBLIGACIONES — CANDIDATO
  // ════════════════════════════════════════════════════════════════════════

  async getRights(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data } = await this.supabase.admin
      .from('process_rights_obligations').select('*').eq('process_id', processId).maybeSingle();
    return { ...(data ?? { process_id: processId, accepted: false, content: {} }), documento: DERECHOS_DOCUMENTO };
  }

  async acceptRights(processId: string, dto: AcceptRightsDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'DERECHOS_OBLIGACIONES', user);

    const { data: previos } = await this.supabase.admin
      .from('process_rights_obligations').select('accepted').eq('process_id', processId).maybeSingle();
    if (previos?.accepted) throw new ConflictException('Ya aceptaste tus derechos y obligaciones.');

    const now = new Date().toISOString();
    const { data, error } = await this.supabase.admin
      .from('process_rights_obligations')
      .upsert({
        process_id: processId,
        accepted: dto.accepted,
        // Queda constancia de la versión del texto que la persona leyó y aceptó.
        content: { ...(dto.content ?? {}), version: DERECHOS_VERSION },
        accepted_at: dto.accepted ? now : null,
        accepted_by: dto.accepted ? user.id : null,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'DERECHOS_OBLIGACIONES', dto.accepted ? 'completed' : 'in_progress', user);
    const grupoDerechos = dto.accepted ? await this.grupoDe(process) : null;
    const modalidadGrupo = grupoDerechos?.config?.diagnostico_modalidad;
    if (modalidadGrupo && !(await this.getDiagnosticRaw(processId))?.data?.['modality']) {
      await this.fijarModalidadDiagnostico(processId, modalidadGrupo, { id: process.evaluator_id, role: 'EVALUADOR', email: '' } as JwtUser);
    }
    if (dto.accepted) {
      await this.notifyEvaluator(process, 'Derechos aceptados',
        `El candidato del expediente ${process.folio} aceptó sus derechos y obligaciones. Ya puedes elegir la modalidad del diagnóstico.`, 'DIAGNOSTICO');
    }
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  2) DIAGNÓSTICO — EVALUADOR
  // ════════════════════════════════════════════════════════════════════════

  async getDiagnostic(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data } = await this.supabase.admin
      .from('diagnostics').select('*').eq('process_id', processId).maybeSingle();
    return data ?? null;
  }

  private async getDiagnosticRaw(processId: string) {
    const { data } = await this.supabase.admin
      .from('diagnostics').select('*').eq('process_id', processId).maybeSingle();
    return data as { result?: string | null; applied_at?: string | null; data: Record<string, unknown> } | null;
  }

  /**
   * Paso 1 — el evaluador elige la modalidad del diagnóstico. A partir de
   * aquí la UI se ramifica: presencial (el candidato sube foto del examen
   * físico) o en línea (el candidato lo contesta dentro de la app).
   */
  async startDiagnostic(processId: string, dto: StartDiagnosticDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    const grupo = await this.grupoDe(process);

    // El tríptico de derechos es información previa a la decisión del candidato.
    const { data: derechos } = await this.supabase.admin
      .from('process_rights_obligations').select('accepted').eq('process_id', processId).maybeSingle();
    if (!derechos?.accepted && !grupo) {
      throw new ConflictException('El candidato debe aceptar primero sus derechos y obligaciones.');
    }
    if ((await this.getDiagnosticRaw(processId))?.result && !grupo) {
      throw new ConflictException('El diagnóstico ya concluyó.');
    }

    // El examen en línea es el oficial del estándar y lo crea el ADMIN; el
    // evaluador no puede aplicarlo si todavía no existe.
    if (dto.modality === 'en_linea') {
      const { count } = await this.supabase.admin
        .from('diagnostic_questions')
        .select('id', { count: 'exact', head: true })
        .eq('estandar_id', process.estandar_id);
      if (!count) {
        throw new ConflictException(
          'El administrador aún no ha creado el examen diagnóstico de este estándar. Solicítalo antes de aplicarlo en línea.',
        );
      }
    }

    if (!grupo) return this.fijarModalidadDiagnostico(processId, dto.modality, user);

    // Modo grupo: una sola modalidad para todos. A quien aún no acepta sus
    // derechos se le aplica en cuanto los acepte (acceptRights).
    await this.guardarConfigGrupo(grupo, { diagnostico_modalidad: dto.modality });
    const pendientes: { nombre: string; motivo: string }[] = [];
    let aplicados = 0;
    for (const m of await this.integrantesDe(grupo.id)) {
      const diag = await this.getDiagnosticRaw(m.id);
      if (diag?.result) { pendientes.push({ nombre: m.nombre, motivo: 'Su diagnóstico ya concluyó.' }); continue; }
      const { data: d } = await this.supabase.admin.from('process_rights_obligations').select('accepted').eq('process_id', m.id).maybeSingle();
      if (!d?.accepted) { pendientes.push({ nombre: m.nombre, motivo: 'Se le aplicará en cuanto acepte sus derechos y obligaciones.' }); continue; }
      await this.fijarModalidadDiagnostico(m.id, dto.modality, user);
      aplicados++;
    }
    await this.auditLogs.log({
      user_id: user.id, action: 'DIAGNOSTICO_GRUPO', entity: 'groups', entityid: grupo.id,
      metadata: { modalidad: dto.modality, aplicados, pendientes: pendientes.length },
    });
    const propio = await this.getDiagnosticRaw(processId);
    return { ...(propio ?? { process_id: processId, data: { modality: dto.modality } }), grupo: { nombre: grupo.name, aplicados, pendientes } };
  }

  /** Guarda la modalidad del diagnóstico de un expediente y lo pone en curso. */
  private async fijarModalidadDiagnostico(processId: string, modality: string, user: JwtUser) {
    const existing = await this.getDiagnosticRaw(processId);
    const { data, error } = await this.supabase.admin
      .from('diagnostics')
      .upsert({
        process_id: processId,
        data: { ...(existing?.data ?? {}), modality },
        applied_by: user.id,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'DIAGNOSTICO', 'in_progress', user);
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  MODO GRUPO — lo que el evaluador configura una vez para todo el grupo
  // ════════════════════════════════════════════════════════════════════════

  /** Grupo del expediente (modo grupo) o null si el expediente es individual. */
  private async grupoDe(process: { group_id?: string | null }): Promise<Record<string, any> | null> {
    if (!process.group_id) return null;
    const { data } = await this.supabase.admin.from('groups').select('*').eq('id', process.group_id).maybeSingle();
    return data ?? null;
  }

  /** Expedientes en curso del grupo (sin cancelados, cerrados ni suspendidos). */
  private async integrantesDe(groupId: string): Promise<{ id: string; participant_id: string; evaluator_id: string; nombre: string; folio: string }[]> {
    const { data } = await this.supabase.admin.from('certification_processes')
      .select('*, participants ( full_name )').eq('group_id', groupId).not('status', 'in', '(CANCELADO,CIERRE)');
    return ((data ?? []) as Record<string, any>[])
      .filter((p) => p.inscripcion_estado !== 'suspendida')
      .map((p) => ({ id: p.id, participant_id: p.participant_id, evaluator_id: p.evaluator_id, folio: p.folio, nombre: p.participants?.full_name ?? p.folio }));
  }

  private async guardarConfigGrupo(grupo: Record<string, any>, cambios: Record<string, unknown>) {
    const config = { ...(grupo.config ?? {}), ...cambios };
    const { error } = await this.supabase.admin.from('groups').update({ config }).eq('id', grupo.id);
    if (error) throw new ConflictException('No se pudo guardar la configuración del grupo: ' + error.message);
    grupo.config = config;
  }

  /** Aviso del evaluador (o la administración) a todos los candidatos del grupo. */
  async avisoAlGrupo(processId: string, mensaje: string, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    const grupo = await this.grupoDe(process);
    if (!grupo) throw new BadRequestException('Este expediente no pertenece a un grupo.');
    const texto = mensaje.trim();
    if (texto.length < 3) throw new BadRequestException('Escribe el aviso.');
    const integrantes = await this.integrantesDe(grupo.id);
    for (const m of integrantes) {
      await this.notifyCandidate(m, `Aviso de tu grupo ${grupo.name}`, texto);
    }
    await this.auditLogs.log({
      user_id: user.id, action: 'AVISO_GRUPO', entity: 'groups', entityid: grupo.id,
      metadata: { enviados: integrantes.length, mensaje: texto.slice(0, 500) },
    });
    return { enviados: integrantes.length, grupo: grupo.name };
  }

  /** Resumen del grupo para el panel del expediente: integrantes y lo configurado. */
  async resumenGrupo(processId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    const grupo = await this.grupoDe(process);
    if (!grupo) return null;
    const integrantes = await this.integrantesDe(grupo.id);
    return {
      id: grupo.id, nombre: grupo.name, integrantes: integrantes.length,
      etapas_visibles: grupo.etapas_visibles ?? [], diagnostico_modalidad: grupo.config?.diagnostico_modalidad ?? null,
      plan_enviado: !!grupo.config?.plan?.enviado,
    };
  }

  /**
   * Examen oficial del estándar de este proceso (el mismo para todos los
   * candidatos de ese estándar; lo arma el ADMIN). El evaluador/admin lo
   * recibe con respuestas correctas para revisar; al candidato nunca se le
   * manda `correct_option_id`.
   */
  async getDiagnosticQuestions(processId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'DIAGNOSTICO', user);
    const { data, error } = await this.supabase.admin
      .from('diagnostic_questions').select('*').eq('estandar_id', process.estandar_id).order('order_index');
    if (error) throw new ConflictException(error.message);
    const questions = data ?? [];
    if (user.role !== 'CANDIDATO') return questions;
    return questions.map((q: { correct_option_id: string | null }) => {
      const { correct_option_id, ...rest } = q;
      return rest;
    });
  }

  /**
   * Paso 2 (modalidad en línea) — el CANDIDATO contesta el examen dentro
   * de la app. Se auto-califican opción múltiple y unir reactivos; las
   * preguntas abiertas las revisa el evaluador al finalizar.
   */
  async submitDiagnosticAnswers(processId: string, dto: SubmitDiagnosticAnswersDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'DIAGNOSTICO', user);

    const existing = await this.getDiagnosticRaw(processId);
    const modality = existing?.data?.['modality'];
    if (modality !== 'en_linea') {
      throw new ConflictException('Este diagnóstico no está configurado en modalidad "en línea".');
    }
    if (existing?.data?.['submitted_at'] || existing?.result) {
      throw new ConflictException('Ya enviaste tus respuestas del diagnóstico.');
    }
    if (!dto.candidate_signature?.startsWith('data:image')) {
      throw new ConflictException('Dibuja tu firma para enviar tu diagnóstico.');
    }

    const { data: questions } = await this.supabase.admin
      .from('diagnostic_questions').select('*').eq('estandar_id', process.estandar_id);
    const byId = new Map((questions ?? []).map((q: any) => [q.id, q]));

    const answerById = new Map(dto.answers.map((a) => [a.question_id, a]));
    const sinResponder = (questions ?? []).filter((q: any) => {
      const a = answerById.get(q.id);
      if (q.type === 'opcion_multiple') return !a?.selected_option_id;
      if (q.type === 'unir_reactivos') {
        const hechos = new Set((a?.matches ?? []).filter((m) => m.selected_left_id).map((m) => m.right_id));
        return (q.options ?? []).some((o: { id: string }) => !hechos.has(o.id));
      }
      return !a?.text?.trim();
    });
    if (sinResponder.length) {
      throw new BadRequestException('Responde todas las preguntas del diagnóstico antes de enviarlo.');
    }

    let autoScore = 0;
    let maxAutoScore = 0;
    for (const q of questions ?? []) {
      if (q.type === 'opcion_multiple' || q.type === 'unir_reactivos') maxAutoScore += Number(q.points);
    }

    const gradedAnswers = dto.answers.map((a) => {
      const q = byId.get(a.question_id);
      if (!q) return { ...a, correct: null };

      if (q.type === 'opcion_multiple') {
        const correct = a.selected_option_id === q.correct_option_id;
        if (correct) autoScore += Number(q.points);
        return { ...a, correct };
      }

      if (q.type === 'unir_reactivos') {
        const total = (q.options ?? []).length;
        const hits = (a.matches ?? []).filter((m) => m.right_id === m.selected_left_id).length;
        const pointsEach = total > 0 ? Number(q.points) / total : 0;
        autoScore += hits * pointsEach;
        return { ...a, correct: total > 0 && hits === total, hits, total };
      }

      return { ...a, correct: null }; // abierta — la revisa el evaluador
    });

    const newData = {
      ...(existing?.data ?? {}),
      answers: gradedAnswers,
      auto_score: Math.round(autoScore * 100) / 100,
      max_auto_score: maxAutoScore,
      candidate_signature: dto.candidate_signature,
      submitted_at: new Date().toISOString(),
    };

    const { data, error } = await this.supabase.admin
      .from('diagnostics')
      .upsert({ process_id: processId, data: newData }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'DIAGNOSTICO', 'in_progress', user, undefined, { submitted: true });
    await this.notifyEvaluator(process, 'Diagnóstico enviado',
      `El candidato del expediente ${process.folio} envió su examen diagnóstico. Ya puedes concluirlo.`, 'DIAGNOSTICO');
    return data;
  }

  /** Modalidad presencial: el candidato firma en la app el examen que contestó en papel. */
  async signPresencialDiagnostic(processId: string, dto: FirmaCandidatoDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'DIAGNOSTICO', user);

    const existing = await this.getDiagnosticRaw(processId);
    if (existing?.data?.['modality'] !== 'presencial') {
      throw new ConflictException('Este diagnóstico no está configurado en modalidad presencial.');
    }
    if (existing.result) throw new ConflictException('El diagnóstico ya concluyó.');
    if (!dto.signature.startsWith('data:image')) throw new ConflictException('Dibuja tu firma.');

    const { data, error } = await this.supabase.admin
      .from('diagnostics')
      .upsert({ process_id: processId, data: { ...existing.data, candidate_signature: dto.signature } }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);
    await this.notifyEvaluator(process, 'Diagnóstico firmado',
      `El candidato del expediente ${process.folio} firmó su examen diagnóstico. Ya puedes concluirlo.`, 'DIAGNOSTICO');
    return data;
  }

  /**
   * Paso 3 (final, ambas modalidades) — el evaluador revisa (foto o
   * respuestas), decide el resultado y cierra la etapa. Fusiona con lo que
   * ya había en `data` (modalidad, respuestas, firma del candidato) en vez
   * de reemplazarlo, para no perder el intento del candidato.
   */
  async saveDiagnostic(processId: string, dto: SaveDiagnosticDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    // El evaluador solo califica: no puede reescribir el intento del
    // candidato ni la calificación automática del examen.
    const evaluatorData = { ...(dto.data ?? {}) };
    for (const key of PROTECTED_DIAGNOSTIC_KEYS) delete evaluatorData[key];
    if (!evaluatorData['decision']) {
      throw new ConflictException('Registra la decisión del candidato: participar o tomar un curso-taller.');
    }

    const existing = await this.getDiagnosticRaw(processId);
    if (!dto.result) throw new ConflictException('Registra el resultado del diagnóstico.');
    if (!existing?.data?.['modality']) throw new ConflictException('Elige primero la modalidad del diagnóstico.');
    if (existing.data['modality'] === 'en_linea' && !existing.data['submitted_at']) {
      throw new ConflictException('El candidato aún no envía sus respuestas.');
    }
    // Ya concluido solo cambia quien había optado por curso-taller y ahora decide participar.
    const concluido = !!existing.result;
    if (concluido && existing.data['decision'] !== 'curso_taller') {
      throw new ConflictException('El diagnóstico ya concluyó y no se puede modificar.');
    }
    // Un diagnóstico nuevo no concluye sin las dos firmas; los ya cerrados no cambian.
    if (!concluido) {
      if (!existing.data['candidate_signature'] && !existing.data['firma_papel']) throw new ConflictException('Falta la firma del candidato en el diagnóstico.');
      if (!String(evaluatorData['evaluator_signature'] ?? '').startsWith('data:image')) {
        throw new ConflictException('Firma el diagnóstico antes de concluirlo.');
      }
    }

    // Si cambia la decisión, la carta de diagnóstico dice otra cosa: el candidato la vuelve a firmar.
    const cambiaDecision = concluido && evaluatorData['decision'] !== existing.data['decision'];
    const { data, error } = await this.supabase.admin
      .from('diagnostics')
      .upsert({
        process_id: processId,
        result: dto.result,
        observations: dto.observations ?? null,
        data: cambiaDecision
          ? { ...sinFirmaCarta(existing.data), ...evaluatorData }
          : { ...existing.data, ...evaluatorData },
        // La carta de interés lleva la fecha en que se aplicó el diagnóstico.
        applied_at: concluido ? existing.applied_at : new Date().toISOString(),
        applied_by: user.id,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    // Curso-taller: la administración lo inscribe en una capacitación del estándar.
    if (evaluatorData['decision'] === 'curso_taller' && existing.data['decision'] !== 'curso_taller') {
      await this.notifications.notifyAdmins({
        type: 'PROCESO',
        title: 'Candidato para curso-taller',
        // QA-0113: el módulo de cursos puede estar apagado; el aviso dice qué hacer en cualquier caso.
        message: `El candidato del expediente ${process.folio} eligió tomar un curso-taller antes de evaluarse. Coordina su capacitación con él; al concluirla, su evaluador registra en el diagnóstico que decide participar y el proceso continúa.`,
        payload: { process_id: processId },
      });
    }

    if (!concluido) await this.markStage(processId, 'DIAGNOSTICO', 'completed', user, dto.observations);
    if (process.status === 'PREPARACION') {
      await this.processes.advanceStatus(processId, 'DIAGNOSTICO', user);
    }
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  3) CARTA COMPROMISO — CANDIDATO
  // ════════════════════════════════════════════════════════════════════════

  async getCommitment(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data } = await this.supabase.admin
      .from('commitment_letters').select('*').eq('process_id', processId).maybeSingle();
    return data ?? null;
  }

  async signCommitment(processId: string, dto: SignCommitmentDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'CARTA_COMPROMISO', user);

    const { data: cartaPrevia } = await this.supabase.admin
      .from('commitment_letters').select('signed').eq('process_id', processId).maybeSingle();
    if (cartaPrevia?.signed) throw new ConflictException('La carta ya está firmada.');

    if (dto.signed) {
      const { data: derechos } = await this.supabase.admin
        .from('process_rights_obligations').select('accepted').eq('process_id', processId).maybeSingle();
      if (!derechos?.accepted) throw new ConflictException('Acepta primero tus derechos y obligaciones.');
      const { data: diagnostic } = await this.supabase.admin
        .from('diagnostics').select('result, data').eq('process_id', processId).maybeSingle();
      if (!diagnostic?.result) {
        throw new ConflictException('La carta se firma después de concluir el diagnóstico.');
      }
      if (diagnostic.data?.decision === 'curso_taller') {
        throw new ConflictException('En el diagnóstico decidiste tomar un curso-taller; tu evaluador debe actualizar esa decisión antes de firmar.');
      }
      if (!diagnostic.data?.firma_candidato_carta) {
        throw new ConflictException('Primero firma tu carta de diagnóstico.');
      }
      if (!dto.signature_path?.startsWith('data:image')) {
        throw new ConflictException('Dibuja tu firma para firmar la carta.');
      }
    }

    const now = new Date().toISOString();
    const { data, error } = await this.supabase.admin
      .from('commitment_letters')
      .upsert({
        process_id: processId,
        content: dto.content ?? null,
        signed: dto.signed,
        signed_at: dto.signed ? now : null,
        signature_path: dto.signature_path ?? null,
        signed_by: dto.signed ? user.id : null,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'CARTA_COMPROMISO', dto.signed ? 'completed' : 'in_progress', user);
    if (dto.signed) await this.notifyEvaluator(process, 'Carta firmada', `El candidato del expediente ${process.folio} firmó su carta de interés. Ya puedes preparar el plan.`, 'PREPARACION_EVALUACION');
    const planGrupo = dto.signed ? (await this.grupoDe(process))?.config?.plan : null;
    if (planGrupo?.enviado) {
      const { data: suPlan } = await this.supabase.admin.from('evaluation_plans').select('status').eq('process_id', processId).maybeSingle();
      if (!suPlan || suPlan.status === 'borrador') {
        try {
          await this.guardarPlan(processId, {
            planned_start: planGrupo.planned_start ?? undefined, planned_end: planGrupo.planned_end ?? undefined,
            location: planGrupo.location ?? undefined, modality: planGrupo.modality ?? undefined,
            criteria: planGrupo.criteria ?? {}, observations: planGrupo.observations ?? undefined, submit: true,
          }, { id: process.evaluator_id, role: 'EVALUADOR', email: '' } as JwtUser);
        } catch {
          // Si aún no puede recibirlo (p. ej. diagnóstico sin concluir), el evaluador lo verá pendiente en el grupo.
        }
      }
    }
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  4) PLAN DE EVALUACIÓN — EVALUADOR propone, ADMIN aprueba (límites de ADMIN)
  // ════════════════════════════════════════════════════════════════════════

  async getPlan(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data } = await this.supabase.admin
      .from('evaluation_plans').select('*').eq('process_id', processId).maybeSingle();
    return data ?? null;
  }

  async savePlan(processId: string, dto: SavePlanDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    if (dto.version !== undefined) {
      const { data: vigente } = await this.supabase.admin.from('evaluation_plans').select('criteria').eq('process_id', processId).maybeSingle();
      if (vigente && Number(vigente.criteria?._version ?? 0) !== dto.version) {
        throw new ConflictException({ codigo: 'CONFLICTO_VERSION', message: 'Alguien más guardó este plan mientras lo editabas. Recarga para ver sus cambios y vuelve a aplicar los tuyos.' });
      }
    }
    const errorFechas = errorFechasPlan(dto.planned_start, dto.planned_end, (dto.criteria as any)?.presentacion?.fecha);
    if (dto.submit && errorFechas) throw new BadRequestException(errorFechas);
    const { version: _v, ...dtoSinVersion } = dto;
    dto = dtoSinVersion;
    const grupo = await this.grupoDe(process);
    if (!grupo) return this.guardarPlan(processId, dto, user);

    // Modo grupo: un solo plan para todos; cada candidato lo acepta por su cuenta.
    // A quien todavía no puede recibirlo se le guarda como borrador y se le
    // envía solo al firmar su carta (signCommitment).
    const { reprogramaciones: _r, ...criteria } = sinFirmaCandidato(dto.criteria);
    await this.guardarConfigGrupo(grupo, {
      plan: {
        planned_start: dto.planned_start ?? null, planned_end: dto.planned_end ?? null, location: dto.location ?? null,
        modality: dto.modality ?? null, criteria, observations: dto.observations ?? null, enviado: !!dto.submit,
      },
    });
    const isAdmin = ADMIN_ROLES.includes(user.role);
    const pendientes: { nombre: string; motivo: string }[] = [];
    let aplicados = 0;
    for (const m of await this.integrantesDe(grupo.id)) {
      const { data: actual } = await this.supabase.admin.from('evaluation_plans').select('status').eq('process_id', m.id).maybeSingle();
      if (actual?.status === 'aprobado' && !isAdmin) {
        pendientes.push({ nombre: m.nombre, motivo: 'Ya aceptó el plan anterior; para reprogramarlo pídelo a la administración.' });
        continue;
      }
      try {
        await this.guardarPlan(m.id, dto, user);
        aplicados++;
      } catch (e) {
        const motivo = e instanceof Error ? e.message : 'No se pudo guardar.';
        if (!dto.submit) { pendientes.push({ nombre: m.nombre, motivo }); continue; }
        try {
          await this.guardarPlan(m.id, { ...dto, submit: false }, user);
          pendientes.push({ nombre: m.nombre, motivo: `Quedó como borrador y se le enviará solo cuando esté listo (${motivo.replace(/\.$/, '')}).` });
        } catch (e2) {
          pendientes.push({ nombre: m.nombre, motivo: e2 instanceof Error ? e2.message : motivo });
        }
      }
    }
    await this.auditLogs.log({
      user_id: user.id, action: 'PLAN_GRUPO', entity: 'groups', entityid: grupo.id,
      metadata: { enviado: !!dto.submit, aplicados, pendientes: pendientes.length },
    });
    const { data: propio } = await this.supabase.admin.from('evaluation_plans').select('*').eq('process_id', processId).maybeSingle();
    return { ...(propio ?? {}), grupo: { nombre: grupo.name, aplicados, pendientes } };
  }

  /** Guarda el plan de un expediente con todas sus reglas (lo usan el modo individual, el de grupo y "copiar plan"). */
  private async guardarPlan(processId: string, dto: SavePlanDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    const { data: planActual } = await this.supabase.admin
      .from('evaluation_plans').select('*').eq('process_id', processId).maybeSingle();
    const isAdmin = ADMIN_ROLES.includes(user.role);
    if (planActual?.status === 'aprobado' && !isAdmin) {
      throw new ConflictException('El plan ya está acordado con el candidato. Para reprogramarlo, pídelo a un administrador.');
    }
    await this.assertEvaluacionAbierta(processId);

    if (dto.submit) {
      const [{ data: diagnostico }, { data: carta }] = await Promise.all([
        this.supabase.admin.from('diagnostics').select('result, data').eq('process_id', processId).maybeSingle(),
        this.supabase.admin.from('commitment_letters').select('signed').eq('process_id', processId).maybeSingle(),
      ]);
      if (!diagnostico?.result || diagnostico.data?.decision === 'curso_taller') {
        throw new ConflictException('El plan se envía cuando el candidato concluye su diagnóstico y decide participar.');
      }
      if (!carta?.signed) throw new ConflictException('El candidato debe firmar primero su carta de interés.');

      const actividades = (dto.criteria?.['actividades'] ?? []) as { fecha?: string }[];
      if (!dto.planned_start || !dto.location) {
        throw new ConflictException('Indica la fecha y el lugar de la evaluación.');
      }
      if (actividades.some((a) => !a.fecha)) {
        throw new ConflictException('Establece la fecha de cada actividad del plan.');
      }
    }

    // Reprogramar un plan ya acordado deja rastro de las fechas anteriores.
    const previas = (planActual?.criteria?.reprogramaciones ?? []) as unknown[];
    const reprogramaciones = planActual?.status === 'aprobado'
      ? [...previas, {
          planned_start: planActual.planned_start, planned_end: planActual.planned_end, location: planActual.location,
          evaluacion: planActual.criteria?.evaluacion ?? null, presentacion: planActual.criteria?.presentacion ?? null,
          approved_at: planActual.approved_at, replaced_at: new Date().toISOString(), replaced_by: user.id,
        }]
      : previas;

    const { data, error } = await this.supabase.admin
      .from('evaluation_plans')
      .upsert({
        process_id: processId,
        planned_start: dto.planned_start ?? null,
        planned_end: dto.planned_end ?? null,
        location: dto.location ?? null,
        modality: dto.modality ?? null,
        // _version sube en cada guardado (concurrencia optimista).
        criteria: {
          ...sinFirmaCandidato(dto.criteria), ...(reprogramaciones.length ? { reprogramaciones } : {}),
          // La petición de cambios sigue visible mientras el evaluador edita; se va al reenviar el plan.
          ...(!dto.submit && planActual?.criteria?.cambios_solicitados ? { cambios_solicitados: planActual.criteria.cambios_solicitados } : {}),
          _version: Number(planActual?.criteria?._version ?? 0) + 1 },
        evaluator_id: process.evaluator_id,
        // El evaluador propone; queda acordado cuando el candidato lo acepta.
        status: dto.submit ? 'propuesto' : 'borrador',
        approved_at: null,
        approved_by: null,
        observations: dto.observations ?? null,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStageIfPresent(processId, 'PLAN_EVALUACION', 'in_progress', user);
    await this.markStage(processId, 'PREPARACION_EVALUACION', 'in_progress', user);
    if (dto.submit) {
      await this.enableStageForCandidate(processId, 'PREPARACION_EVALUACION');
      await this.notifyCandidate(process, 'Plan de evaluación listo', 'Tu evaluador te envió el plan de evaluación. Revísalo y confirma si estás de acuerdo.');
    }
    return data;
  }

  /**
   * Modo grupo: el evaluador arma el plan una vez (en un expediente) y lo usa
   * para otros candidatos del mismo estándar. Cada destino pasa por las mismas
   * reglas de `savePlan` (diagnóstico concluido, carta firmada, plan no
   * acordado…); los que no cumplan se reportan uno por uno, sin frenar a los demás.
   */
  async copiarPlan(origenId: string, dto: { destinos: string[]; submit?: boolean }, user: JwtUser) {
    const origen = await this.processes.getProcessForActor(origenId, user);
    this.requireEvaluatorOrAdmin(origen, user);
    const { data: plan } = await this.supabase.admin
      .from('evaluation_plans').select('*').eq('process_id', origenId).maybeSingle();
    if (!plan) throw new NotFoundException('Ese expediente todavía no tiene un plan que copiar.');

    // Las fechas anteriores y la firma son de cada expediente / evaluador, no del plan.
    const { reprogramaciones: _r, evaluator_signature: firma, ...criteria } = (plan.criteria ?? {}) as Record<string, unknown>;
    const resultados: { process_id: string; ok: boolean; error?: string }[] = [];
    for (const destino of [...new Set(dto.destinos)].filter((d) => d !== origenId)) {
      try {
        const p = await this.processes.getOpenProcessForActor(destino, user);
        if (p.estandar_id !== origen.estandar_id) throw new ConflictException('Es de otro estándar: sus actividades no coinciden.');
        if (dto.submit && !(firma && p.evaluator_id === origen.evaluator_id)) {
          throw new ConflictException('El plan de origen no tiene tu firma: fírmalo antes de enviarlo a los demás.');
        }
        await this.guardarPlan(destino, {
          planned_start: plan.planned_start ?? undefined,
          planned_end: plan.planned_end ?? undefined,
          location: plan.location ?? undefined,
          modality: plan.modality ?? undefined,
          criteria: { ...criteria, ...(firma && p.evaluator_id === origen.evaluator_id ? { evaluator_signature: firma } : {}) },
          submit: !!dto.submit,
        }, user);
        resultados.push({ process_id: destino, ok: true });
      } catch (e) {
        resultados.push({ process_id: destino, ok: false, error: e instanceof Error ? e.message : 'No se pudo copiar.' });
      }
    }
    const ok = resultados.filter((r) => r.ok).length;
    await this.auditLogs.log({
      user_id: user.id, action: 'PLAN_COPIADO', entity: 'certification_processes', entityid: origenId,
      metadata: { destinos: resultados, enviado: !!dto.submit },
    });
    return { copiados: ok, fallidos: resultados.length - ok, resultados };
  }

  /** Documentos ya acordados que el candidato todavía no firma con su propio trazo. */
  async firmasPendientes(processId: string, user: JwtUser): Promise<DocumentoFirmado[]> {
    const process = await this.processes.getProcessForActor(processId, user);
    if (user.role !== 'CANDIDATO') return [];
    await this.requireCandidateOwner(process, user);
    const [{ data: diagnostico }, { data: plan }, { data: cedula }, { data: resultados }] = await Promise.all([
      this.supabase.admin.from('diagnostics').select('result, data').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('evaluation_plans').select('status, criteria').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('evaluation_cedulas').select('data').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('results_presentations').select('participant_accepted').eq('process_id', processId).maybeSingle(),
    ]);
    const pendientes: DocumentoFirmado[] = [];
    // La carta de diagnóstico lleva su propia firma: ya no se toma la del examen.
    // Con juicio emitido o expediente cerrado ya no se pide (expedientes anteriores a la firma propia).
    const yaJuzgado = ['DICTAMEN', 'RESULTADOS', 'AUN_NO_COMPETENTE', 'TRAMITE', 'EMISION', 'CIERRE', 'CANCELADO'].includes(process.status);
    if (diagnostico?.result && !diagnostico.data?.firma_candidato_carta && !yaJuzgado) pendientes.push('carta_diagnostico');
    if (plan?.status === 'aprobado' && !plan.criteria?.firma_candidato && !plan.criteria?.firma_papel) pendientes.push('plan');
    const respondio = resultados?.participant_accepted !== null && resultados?.participant_accepted !== undefined;
    if (respondio && cedula && !cedula.data?.firma_candidato_instrumento) pendientes.push('instrumento');
    if (respondio && cedula && !cedula.data?.firma_candidato_cedula) pendientes.push('cedula');
    return pendientes;
  }

  /** El candidato firma un documento ya acordado que quedó sin su firma. No cambia nada más del documento. */
  async firmarDocumento(processId: string, documento: DocumentoFirmado, firma: string, user: JwtUser, origen: OrigenFirma = {}) {
    if (!esFirmaDibujada(firma)) throw new ConflictException('Dibuja tu firma en el recuadro.');
    const pendientes = await this.firmasPendientes(processId, user);
    if (!pendientes.includes(documento)) throw new ConflictException('Este documento no tiene una firma pendiente.');
    const trazo = firmaDe(firma, origen);
    if (documento === 'carta_diagnostico') {
      const { data: diag } = await this.supabase.admin.from('diagnostics').select('data').eq('process_id', processId).single();
      const { error } = await this.supabase.admin.from('diagnostics')
        .update({ data: { ...(diag?.data ?? {}), firma_candidato_carta: trazo } }).eq('process_id', processId);
      if (error) throw new ConflictException(error.message);
    } else if (documento === 'plan') {
      const { data: plan } = await this.supabase.admin.from('evaluation_plans').select('criteria').eq('process_id', processId).single();
      const { error } = await this.supabase.admin.from('evaluation_plans')
        .update({ criteria: { ...(plan?.criteria ?? {}), firma_candidato: trazo } }).eq('process_id', processId);
      if (error) throw new ConflictException(error.message);
    } else {
      const { data: cedula } = await this.supabase.admin.from('evaluation_cedulas').select('data').eq('process_id', processId).single();
      const campo = documento === 'instrumento' ? 'firma_candidato_instrumento' : 'firma_candidato_cedula';
      const { error } = await this.supabase.admin.from('evaluation_cedulas')
        .update({ data: { ...(cedula?.data ?? {}), [campo]: trazo } }).eq('process_id', processId);
      if (error) throw new ConflictException(error.message);
    }
    return { ok: true, pendientes: pendientes.filter((d) => d !== documento) };
  }

  async respondPlan(processId: string, dto: RespondPlanDto, user: JwtUser, origen: OrigenFirma = {}) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'PREPARACION_EVALUACION', user);

    const { data: plan } = await this.supabase.admin
      .from('evaluation_plans').select('*').eq('process_id', processId).maybeSingle();
    if (plan?.status !== 'propuesto') {
      throw new ConflictException('Tu evaluador aún no te propone un plan de evaluación.');
    }
    const { data: carta } = await this.supabase.admin
      .from('commitment_letters').select('signed').eq('process_id', processId).maybeSingle();
    if (dto.accepted && !carta?.signed) {
      throw new ConflictException('Primero firma tu carta de solicitud de interés.');
    }
    if (dto.accepted && !esFirmaDibujada(dto.firma)) {
      throw new ConflictException('Firma el plan de evaluación en el recuadro para aceptarlo.');
    }

    const now = new Date().toISOString();
    const { data, error } = await this.supabase.admin
      .from('evaluation_plans')
      .update(dto.accepted
        ? { status: 'aprobado', approved_at: now, approved_by: user.id, criteria: { ...(plan.criteria ?? {}), firma_candidato: firmaDe(dto.firma!, origen) } }
        // Lo que pide el candidato va aparte: las indicaciones del evaluador no se tocan.
        : { status: 'borrador', criteria: { ...(plan.criteria ?? {}), cambios_solicitados: { comentarios: dto.comentarios?.trim() || null, at: now } } })
      .eq('process_id', processId)
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    if (dto.accepted) {
      await this.markStageIfPresent(processId, 'PLAN_EVALUACION', 'completed', user);
      await this.markStage(processId, 'PREPARACION_EVALUACION', 'completed', user, 'Plan de evaluación acordado.');
      if (['PREPARACION', 'DIAGNOSTICO'].includes(process.status)) {
        await this.processes.advanceStatus(processId, 'EVALUACION', user);
      }
      // Con el plan acordado, al candidato le toca entregar sus productos.
      await this.enableStageForCandidate(processId, 'RECOPILACION_EVIDENCIAS');
    }
    await this.notifyEvaluator(process,
      dto.accepted ? 'Plan aceptado' : 'El candidato pide cambios al plan',
      dto.accepted
        ? `El candidato del expediente ${process.folio} aceptó el plan. Ya puedes aplicar el instrumento.`
        : `El candidato del expediente ${process.folio} pidió cambios: ${dto.comentarios ?? 'sin comentarios'}.`,
      dto.accepted ? 'RECOPILACION_EVIDENCIAS' : 'PREPARACION_EVALUACION');
    return data;
  }

  async reviewPlan(processId: string, dto: ReviewPlanDto, user: JwtUser) {
    await this.processes.getProcessRaw(processId); // valida que exista
    if (!ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Solo un administrador puede aprobar o rechazar el plan de evaluación.');
    }
    const { data: current } = await this.supabase.admin
      .from('evaluation_plans').select('*').eq('process_id', processId).maybeSingle();
    if (!current) throw new NotFoundException('El evaluador aún no ha propuesto un plan de evaluación.');
    if (dto.approve) throw new ConflictException('El plan queda acordado cuando el candidato lo acepta.');

    const now = new Date().toISOString();
    const { data, error } = await this.supabase.admin
      .from('evaluation_plans')
      .update({
        status: dto.approve ? 'aprobado' : 'rechazado',
        approved_at: dto.approve ? now : null,
        approved_by: dto.approve ? user.id : null,
        observations: dto.observations ?? current.observations,
      })
      .eq('process_id', processId)
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStageIfPresent(processId, 'PLAN_EVALUACION', dto.approve ? 'completed' : 'in_progress', user, dto.observations);

    if (dto.approve) {
      const process = await this.processes.getProcessRaw(processId);
      if (['PREPARACION', 'DIAGNOSTICO'].includes(process.status)) {
        await this.processes.advanceStatus(processId, 'EVALUACION', user);
      }
    }
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  5) PREPARACIÓN DE LA EVALUACIÓN — etapa operativa sin tabla propia
  // ════════════════════════════════════════════════════════════════════════

  async completePreparacion(processId: string, dto: CompleteGenericStageDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    await this.assertPlanAcordado(processId);
    return this.markStage(processId, 'PREPARACION_EVALUACION', 'completed', user, dto.notes, dto.metadata);
  }

  /** Usado por EvidencesService al recibir la primera evidencia de un proceso. */
  async touchEvidenceStage(processId: string, user: JwtUser) {
    const stage = await this.getStageRow(processId, 'RECOPILACION_EVIDENCIAS');
    if (stage.status === 'pending') {
      await this.markStage(processId, 'RECOPILACION_EVIDENCIAS', 'in_progress', user);
    }
  }

  // ════════════════════════════════════════════════════════════════════════
  //  6) RECOPILACIÓN DE EVIDENCIAS — cierre de la etapa (la carga vive en
  //     EvidencesService/EvidencesController, tabla `evidences`)
  // ════════════════════════════════════════════════════════════════════════

  /**
   * Productos que pide el EC (una lista de cotejo con producto = un archivo
   * que el candidato debe subir) y su estado de entrega.
   */
  async getRequiredProducts(processId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    return this.requiredProductsStatus(processId, process.estandar_id);
  }

  private async requiredProductsStatus(processId: string, estandarId: string) {
    const { data: guias } = await this.supabase.admin
      .from('guias_observacion').select('*')
      .eq('estandar_id', estandarId).eq('vigente', true).order('orden');
    const productos = (guias ?? []).filter((g: any) => g.tipo === 'lista_cotejo');
    const { data: evidences } = await this.supabase.admin
      .from('evidences').select('id, guia_id, status, file_name, created_at, uploaded_by, notes').eq('process_id', processId);
    const evs = (evidences ?? []) as any[];
    return productos.map((g: any) => {
      const mine = evs.filter((e) => e.guia_id === g.id);
      return {
        guia_id: g.id,
        titulo: g.titulo,
        producto: g.producto || g.titulo,
        elemento: g.elemento ?? null,
        instrucciones: g.instrucciones ?? null,
        // Una entrega rechazada no cuenta: el candidato debe volver a subirlo.
        entregado: mine.some((e) => e.status !== 'rechazada'),
        validado: mine.some((e) => e.status === 'validada'),
        pendiente: mine.some((e) => e.status === 'pendiente'),
        evidencias: mine,
      };
    });
  }

  /**
   * Cierra la recopilación: el evaluador ya aplicó todo el instrumento
   * (todos los reactivos con SÍ/NO) y no quedan productos por revisar.
   */
  async completeEvidenceStage(processId: string, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    const { data: evidences } = await this.supabase.admin
      .from('evidences').select('status, evidence_type').eq('process_id', processId);
    // QA-0106: la foto del diagnóstico presencial y los documentos firmados no son productos de esta etapa.
    if ((evidences ?? []).some((e: { status: string; evidence_type?: string }) =>
      e.status === 'pendiente' && !NO_PRODUCTO.includes(e.evidence_type ?? ''))) {
      throw new ConflictException('Hay evidencias pendientes de validar.');
    }

    const productos = await this.requiredProductsStatus(processId, process.estandar_id);
    const faltantes = productos.filter((p) => !p.entregado);
    if (faltantes.length) {
      throw new ConflictException(`Faltan productos por entregar: ${faltantes.map((p) => p.producto).join(', ')}.`);
    }

    // El instrumento (IEC) se aplica después, en Emisión de juicio; ahí se exige completo.
    return this.markStage(processId, 'RECOPILACION_EVIDENCIAS', 'completed', user);
  }

  // ════════════════════════════════════════════════════════════════════════
  //  7) INSTRUMENTO DE EVALUACIÓN — evaluation_reactivos (sin UNIQUE en BD,
  //     así que el upsert se hace a mano: SELECT existentes, split insert/update)
  // ════════════════════════════════════════════════════════════════════════

  private async vigentReactivoIds(estandarId: string): Promise<string[]> {
    const { data: guias } = await this.supabase.admin
      .from('guias_observacion')
      .select('id, reactivos ( id )')
      .eq('estandar_id', estandarId)
      .eq('vigente', true);
    return (guias ?? []).flatMap((g: any) => (g.reactivos ?? []).map((r: any) => r.id));
  }

  async getInstrument(processId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    // Contiene la evaluación en curso y las respuestas de las baterías: el candidato no la ve.
    this.requireEvaluatorOrAdmin(process, user);
    const { data, error } = await this.supabase.admin
      .from('evaluation_reactivos')
      .select(`
        *,
        reactivos (
          id, codigo_reactivo, descripcion, peso, es_actitud_valor, orden, criterio,
          guias_observacion ( * )
        )
      `)
      .eq('process_id', processId);
    if (error) throw new ConflictException(error.message);

    const rows = (data ?? []) as any[];
    rows.sort((a, b) => {
      const gOrdA = a.reactivos?.guias_observacion?.orden ?? 0;
      const gOrdB = b.reactivos?.guias_observacion?.orden ?? 0;
      if (gOrdA !== gOrdB) return gOrdA - gOrdB;
      return (a.reactivos?.orden ?? 0) - (b.reactivos?.orden ?? 0);
    });
    const { data: preguntas } = await this.supabase.admin
      .from('reactivo_preguntas').select('reactivo_id').in('reactivo_id', rows.map((r) => r.reactivo_id));
    const enBanco = new Map<string, number>();
    for (const p of (preguntas ?? []) as { reactivo_id: string }[]) enBanco.set(p.reactivo_id, (enBanco.get(p.reactivo_id) ?? 0) + 1);
    return rows.map((r) => ({ ...r, bateria_total: r.bateria?.preguntas?.length ?? enBanco.get(r.reactivo_id) ?? 0 }));
  }

  async initInstrument(processId: string, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    await this.assertPlanAcordado(processId);
    await this.assertEvaluacionAbierta(processId);

    const reactivoIds = await this.vigentReactivoIds(process.estandar_id);
    if (!reactivoIds.length) {
      throw new ConflictException('El estándar no tiene reactivos configurados en una guía vigente.');
    }

    const { data: existing } = await this.supabase.admin
      .from('evaluation_reactivos').select('reactivo_id').eq('process_id', processId);
    const existingIds = new Set((existing ?? []).map((e: { reactivo_id: string }) => e.reactivo_id));
    const toInsert = reactivoIds
      .filter((id) => !existingIds.has(id))
      .map((id) => ({ process_id: processId, reactivo_id: id, respuesta: null }));

    // Un expediente iniciado conserva sus preguntas aunque después se actualice el banco.
    const banco = await this.preguntasDelBanco(toInsert.map((r) => r.reactivo_id));
    for (const row of toInsert as (typeof toInsert[number] & { bateria?: unknown })[]) {
      const preguntas = banco.get(row.reactivo_id);
      if (preguntas) row.bateria = { preguntas, respuestas: {}, aciertos: 0, total: preguntas.length };
    }

    if (toInsert.length) {
      const { error } = await this.supabase.admin.from('evaluation_reactivos').insert(toInsert);
      if (error) throw new ConflictException(error.message);
    }

    await this.markStageIfPresent(processId, 'INSTRUMENTO_EVALUACION', 'in_progress', user);
    const stage = await this.getStageRow(processId, 'RECOPILACION_EVIDENCIAS');
    if (stage.status === 'pending') await this.markStage(processId, 'RECOPILACION_EVIDENCIAS', 'in_progress', user);
    return { created: toInsert.length };
  }

  private async preguntasDelBanco(reactivoIds: string[]): Promise<Map<string, PreguntaBateria[]>> {
    const banco = new Map<string, PreguntaBateria[]>();
    if (!reactivoIds.length) return banco;
    const { data } = await this.supabase.admin
      .from('reactivo_preguntas').select('reactivo_id, orden, enunciado, opciones, correcta').in('reactivo_id', reactivoIds).order('orden');
    for (const { reactivo_id, ...p } of (data ?? []) as (PreguntaBateria & { reactivo_id: string })[]) {
      banco.set(reactivo_id, [...(banco.get(reactivo_id) ?? []), p]);
    }
    return banco;
  }

  private async filaDeReactivo(processId: string, reactivoId: string) {
    const { data } = await this.supabase.admin
      .from('evaluation_reactivos').select('*').eq('process_id', processId).eq('reactivo_id', reactivoId).maybeSingle();
    if (!data) throw new NotFoundException('Ese reactivo no pertenece al instrumento de este expediente.');
    return data;
  }

  /** Guarda un solo reactivo al calificarlo; solo cambia los campos que recibe. */
  async saveReactivo(processId: string, dto: ReactivoRespuestaDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    await this.assertPlanAcordado(processId);
    await this.assertEvaluacionAbierta(processId);

    const fila = await this.filaDeReactivo(processId, dto.reactivo_id);
    const { data, error } = await this.supabase.admin
      .from('evaluation_reactivos')
      .update({
        ...(dto.respuesta !== undefined ? { respuesta: dto.respuesta } : {}),
        ...(dto.observaciones !== undefined ? { observaciones: dto.observaciones || null } : {}),
        ...(dto.modalidad ? { modalidad: dto.modalidad } : {}),
        evaluated_by: user.id,
        evaluated_at: new Date().toISOString(),
      })
      .eq('id', fila.id)
      .select('id, reactivo_id, respuesta, observaciones, modalidad, evaluated_at')
      .single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  /** Batería de un reactivo: la copia del expediente o, si aún no tiene, la del banco. */
  async getBateria(processId: string, reactivoId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    const fila = await this.filaDeReactivo(processId, reactivoId);
    if (fila.bateria) return fila.bateria;
    const preguntas = (await this.preguntasDelBanco([reactivoId])).get(reactivoId) ?? [];
    return { preguntas, respuestas: {}, aciertos: 0, total: preguntas.length };
  }

  /** Respuestas del candidato. Los aciertos orientan al evaluador, que sigue marcando Sí o No. */
  async saveBateria(processId: string, reactivoId: string, dto: RespuestasBateriaDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    await this.assertPlanAcordado(processId);
    await this.assertEvaluacionAbierta(processId);

    const fila = await this.filaDeReactivo(processId, reactivoId);
    const preguntas: PreguntaBateria[] = fila.bateria?.preguntas ?? (await this.preguntasDelBanco([reactivoId])).get(reactivoId) ?? [];
    if (!preguntas.length) throw new ConflictException('Este reactivo no tiene batería de preguntas.');
    const { respuestas, aciertos, invalidas } = calcularAciertos(preguntas, dto.respuestas);
    if (invalidas.length) throw new ConflictException(`Respuesta no válida en: ${invalidas.join(', ')}.`);

    const bateria = { preguntas, respuestas, aciertos, total: preguntas.length };
    const { error } = await this.supabase.admin
      .from('evaluation_reactivos').update({ bateria, evaluated_by: user.id, evaluated_at: new Date().toISOString() }).eq('id', fila.id);
    if (error) throw new ConflictException(error.message);
    return bateria;
  }

  async bulkSaveReactivos(processId: string, dto: BulkReactivosDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    await this.assertPlanAcordado(processId);
    await this.assertEvaluacionAbierta(processId);

    const reactivoIds = dto.records.map((r) => r.reactivo_id);
    const { data: existing } = await this.supabase.admin
      .from('evaluation_reactivos')
      .select('id, reactivo_id')
      .eq('process_id', processId)
      .in('reactivo_id', reactivoIds);
    const existingMap = new Map((existing ?? []).map((e: { id: string; reactivo_id: string }) => [e.reactivo_id, e.id]));

    const now = new Date().toISOString();
    const toInsert = dto.records
      .filter((r) => !existingMap.has(r.reactivo_id))
      .map((r) => ({
        process_id: processId,
        reactivo_id: r.reactivo_id,
        respuesta: r.respuesta ?? null,
        observaciones: r.observaciones ?? null,
        ...(r.modalidad ? { modalidad: r.modalidad } : {}),
        evaluated_by: user.id,
        evaluated_at: now,
      }));
    const toUpdate = dto.records.filter((r) => existingMap.has(r.reactivo_id));

    if (toInsert.length) {
      const { error } = await this.supabase.admin.from('evaluation_reactivos').insert(toInsert);
      if (error) throw new ConflictException(error.message);
    }
    for (const r of toUpdate) {
      const { error } = await this.supabase.admin
        .from('evaluation_reactivos')
        .update({
          respuesta: r.respuesta ?? null, observaciones: r.observaciones ?? null, evaluated_by: user.id, evaluated_at: now,
          ...(r.modalidad ? { modalidad: r.modalidad } : {}),
        })
        .eq('id', existingMap.get(r.reactivo_id));
      if (error) throw new ConflictException(error.message);
    }

    const allReactivoIds = await this.vigentReactivoIds(process.estandar_id);
    const { data: allRows } = await this.supabase.admin
      .from('evaluation_reactivos').select('reactivo_id, respuesta').eq('process_id', processId);
    const answered = new Set((allRows ?? []).filter((r: any) => r.respuesta !== null).map((r: any) => r.reactivo_id));
    const complete = allReactivoIds.length > 0 && allReactivoIds.every((id) => answered.has(id));

    await this.markStageIfPresent(processId, 'INSTRUMENTO_EVALUACION', complete ? 'completed' : 'in_progress', user);
    return this.getInstrument(processId, user);
  }

  // ════════════════════════════════════════════════════════════════════════
  //  8) CÉDULA DE EVALUACIÓN — cierre formal, un solo registro por proceso
  // ════════════════════════════════════════════════════════════════════════

  async getCedula(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'PRESENTACION_RESULTADOS', user);
    const { data } = await this.supabase.admin
      .from('evaluation_cedulas').select('*').eq('process_id', processId).maybeSingle();
    return data ?? null;
  }

  /** Calcula la cédula en vivo (sin guardar) — para que el evaluador vea el resultado mientras evalúa. */
  async previewCedula(processId: string, user: JwtUser): Promise<CedulaCalculada> {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    return this.computeCedula(processId, process.estandar_id);
  }

  async computeCedula(processId: string, estandarId: string): Promise<CedulaCalculada> {
    const [{ data: estandar }, { data: answers }] = await Promise.all([
      this.supabase.admin.from('estandares').select('*').eq('id', estandarId).single(),
      this.supabase.admin.from('evaluation_reactivos').select('*, reactivos ( guia_id )').eq('process_id', processId),
    ]);
    const answerBy = new Map((answers ?? []).map((a: any) => [a.reactivo_id, a]));
    // Un proceso ya iniciado conserva el instrumento con el que empezó, aunque
    // después se actualice el del estándar.
    const guiaIds = [...new Set((answers ?? []).map((a: any) => a.reactivos?.guia_id).filter(Boolean))];
    const guiasQuery = this.supabase.admin.from('guias_observacion').select('*, reactivos ( * )');
    const { data: guias } = guiaIds.length
      ? await guiasQuery.in('id', guiaIds).order('orden')
      : await guiasQuery.eq('estandar_id', estandarId).eq('vigente', true).order('orden');
    const retro = (estandar?.retroalimentacion ?? {}) as Record<string, string>;

    const reactivos: CedulaReactivo[] = [];
    for (const g of (guias ?? []) as any[]) {
      const rs = [...(g.reactivos ?? [])]
        .filter((r: any) => !guiaIds.length || answerBy.has(r.id))
        .sort((a: any, b: any) => (a.orden ?? 0) - (b.orden ?? 0));
      for (const r of rs) {
        const a: any = answerBy.get(r.id);
        const respuesta: boolean | null = a ? a.respuesta : null;
        const peso = Number(r.peso) || 0;
        const puntaje = r.es_actitud_valor
          ? (respuesta === false ? -peso : 0)
          : (respuesta === true ? peso : 0);
        reactivos.push({
          reactivo_id: r.id,
          codigo: r.codigo_reactivo,
          criterio: (r.criterio as string | null)?.trim() || criterioDe(r.codigo_reactivo),
          descripcion: r.descripcion,
          peso,
          es_actitud_valor: !!r.es_actitud_valor,
          instrumento: g.titulo,
          tipo: g.tipo ?? 'guia_observacion',
          respuesta,
          observaciones: a?.observaciones ?? null,
          modalidad: a?.modalidad ?? null,
          puntaje,
        });
      }
    }

    const puntajeMaximo = reactivos.filter((r) => !r.es_actitud_valor).reduce((s, r) => s + r.peso, 0);
    const penalizacion = reactivos.filter((r) => r.es_actitud_valor && r.respuesta === false).reduce((s, r) => s + r.peso, 0);
    const contestados = reactivos.filter((r) => r.respuesta !== null).length;
    const minimo = estandar?.puntaje_minimo != null ? Number(estandar.puntaje_minimo) : null;
    const { obtenido, criterios, sinCubrir, completo, juicio } = calcularJuicio(reactivos, minimo);

    return {
      puntaje_maximo: round2(puntajeMaximo),
      puntaje_minimo: minimo,
      puntaje_obtenido: round2(obtenido),
      penalizacion_ahv: round2(penalizacion),
      reactivos_total: reactivos.length,
      reactivos_contestados: contestados,
      reactivos_cumplidos: reactivos.filter((r) => r.respuesta === true).length,
      criterios_total: criterios.length,
      criterios_cubiertos: criterios.length - sinCubrir.length,
      criterios_sin_cubrir: sinCubrir,
      completo,
      juicio_sugerido: juicio,
      areas_oportunidad: reactivos
        .filter((r) => r.respuesta === false)
        .map((r) => ({
          codigo: r.codigo,
          criterio: r.criterio,
          descripcion: r.descripcion,
          retroalimentacion: retro[r.criterio] || retro[r.criterio.toUpperCase()] || `Reforzar: ${r.descripcion.replace(/[,;.\s]+$/, '')}.`,
        })),
      reactivos,
    };
  }

  /** Guarda la cédula calculada (se llama al emitir el juicio). */
  async closeCedula(
    processId: string,
    dto: CloseCedulaDto & { mejores_practicas?: string; recomendaciones?: string; incidencias?: string; evaluator_signature?: string },
    user: JwtUser,
  ) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    const { data: juicioPrevio } = await this.supabase.admin
      .from('process_judgments').select('process_id').eq('process_id', processId).maybeSingle();
    if (juicioPrevio) throw new ConflictException('El juicio ya se emitió; la cédula ya no se puede modificar.');

    const cedula = await this.computeCedula(processId, process.estandar_id);
    if (!cedula.completo) {
      throw new ConflictException('No se puede cerrar la cédula: faltan reactivos por evaluar en el instrumento.');
    }
    const porcentaje = cedula.puntaje_maximo > 0
      ? round2((cedula.puntaje_obtenido / cedula.puntaje_maximo) * 100) : 0;

    // La cédula debe empatar con la fecha final establecida en el plan.
    const { data: plan } = await this.supabase.admin
      .from('evaluation_plans').select('planned_start, planned_end').eq('process_id', processId).maybeSingle();
    const fechaDocumento = plan?.planned_end ?? plan?.planned_start ?? new Date().toISOString().slice(0, 10);

    const { data, error: upsertErr } = await this.supabase.admin
      .from('evaluation_cedulas')
      .upsert({
        process_id: processId,
        total_score: porcentaje,
        observations: dto.observations ?? null,
        generated_at: new Date().toISOString(),
        generated_by: user.id,
        data: {
          ...cedula,
          peso_obtenido: cedula.puntaje_obtenido,
          peso_total: cedula.puntaje_maximo,
          mejores_practicas: dto.mejores_practicas ?? null,
          recomendaciones: dto.recomendaciones ?? null,
          incidencias: dto.incidencias ?? null,
          fecha_documento: fechaDocumento,
          evaluator_signature: dto.evaluator_signature ?? null,
        },
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (upsertErr) throw new ConflictException(upsertErr.message);

    await this.markStageIfPresent(processId, 'CEDULA_EVALUACION', 'completed', user, dto.observations);
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  Requisitos obligatorios antes de permitir dictamen COMPETENTE
  // ════════════════════════════════════════════════════════════════════════

  /** GET readiness — solo el evaluador asignado o un admin (el candidato no ve este checklist). */
  async checkReadinessForActor(processId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    return this.checkReadinessForCompetente(processId);
  }

  async checkReadinessForCompetente(processId: string): Promise<{ ready: boolean; missing: string[] }> {
    const process = await this.processes.getProcessRaw(processId);
    const missing: string[] = [];

    const { data: rights } = await this.supabase.admin
      .from('process_rights_obligations').select('accepted').eq('process_id', processId).maybeSingle();
    if (!rights || !rights.accepted) missing.push('El candidato no ha aceptado sus derechos y obligaciones.');

    const { data: commitment } = await this.supabase.admin
      .from('commitment_letters').select('signed').eq('process_id', processId).maybeSingle();
    if (!commitment || !commitment.signed) missing.push('La carta compromiso no ha sido firmada.');

    const { data: plan } = await this.supabase.admin
      .from('evaluation_plans').select('status').eq('process_id', processId).maybeSingle();
    if (plan?.status !== 'aprobado') missing.push('El candidato aún no acepta el plan de evaluación.');

    const productos = await this.requiredProductsStatus(processId, process.estandar_id);
    const faltantes = productos.filter((p) => !p.entregado);
    if (faltantes.length) missing.push(`Faltan productos: ${faltantes.map((p) => p.producto).join(', ')}.`);

    const { data: evidences } = await this.supabase.admin
      .from('evidences').select('status, evidence_type').eq('process_id', processId);
    // QA-0153: mismo criterio que completeEvidenceStage (QA-0106) — la foto del diagnóstico no es producto.
    if ((evidences ?? []).some((e: { status: string; evidence_type?: string }) =>
      e.status === 'pendiente' && !NO_PRODUCTO.includes(e.evidence_type ?? ''))) missing.push('Hay evidencias pendientes de validar.');

    const cedula = await this.computeCedula(processId, process.estandar_id);
    if (!cedula.reactivos_total) missing.push('El estándar no tiene instrumento de evaluación configurado.');
    else if (!cedula.completo) missing.push('Faltan reactivos por evaluar en el instrumento.');
    if (cedula.puntaje_minimo == null) missing.push('El estándar no tiene puntaje mínimo configurado (lo captura el administrador).');
    else if (cedula.completo && cedula.juicio_sugerido !== 'competente') {
      missing.push(`El resultado del instrumento no alcanza COMPETENTE (${cedula.puntaje_obtenido} de ${cedula.puntaje_minimo} mínimo${cedula.criterios_sin_cubrir.length ? `; criterios sin cubrir: ${cedula.criterios_sin_cubrir.join(', ')}` : ''}).`);
    }

    return { ready: missing.length === 0, missing };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  PRE-CALIFICACIÓN — resultado previo al juicio definitivo. El candidato
  //  no la ve; las correcciones posteriores llevan motivo e historial.
  // ════════════════════════════════════════════════════════════════════════

  private requireEvaluadorAsignado(process: { evaluator_id: string }, user: JwtUser) {
    if (user.role !== 'EVALUADOR' || process.evaluator_id !== user.id) {
      throw new ForbiddenException('Solo el evaluador asignado puede pre-calificar este expediente.');
    }
  }

  private async juicioEmitido(processId: string) {
    const { data } = await this.supabase.admin
      .from('process_judgments').select('process_id').eq('process_id', processId).maybeSingle();
    return !!data;
  }

  async getPrecalificacion(processId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    const { data } = await this.supabase.admin
      .from('process_precalificaciones').select('*').eq('process_id', processId).maybeSingle();
    return data ?? null;
  }

  async emitPrecalificacion(processId: string, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluadorAsignado(process, user);

    if (await this.juicioEmitido(processId)) throw new ConflictException('El juicio de este expediente ya se emitió.');
    const { data: previa } = await this.supabase.admin
      .from('process_precalificaciones').select('id').eq('process_id', processId).maybeSingle();
    if (previa) throw new ConflictException('La pre-calificación ya se emitió. Corrige los reactivos que hagan falta.');

    // Solo pide el instrumento completo; las evidencias no condicionan la calificación.
    const cedula = await this.computeCedula(processId, process.estandar_id);
    if (!cedula.reactivos_total) throw new ConflictException('El estándar no tiene instrumento de evaluación configurado.');
    if (!cedula.completo) throw new ConflictException('Evalúa todos los reactivos del instrumento antes de pre-calificar.');
    const { data, error } = await this.supabase.admin
      .from('process_precalificaciones')
      .insert({
        process_id: processId,
        puntaje_obtenido: cedula.puntaje_obtenido,
        puntaje_minimo: cedula.puntaje_minimo,
        juicio_sugerido: cedula.juicio_sugerido,
        criterios_total: cedula.criterios_total,
        criterios_cubiertos: cedula.criterios_cubiertos,
        data: {
          reactivos: cedula.reactivos.map((r) => ({
            reactivo_id: r.reactivo_id, codigo: r.codigo, respuesta: r.respuesta, observaciones: r.observaciones, modalidad: r.modalidad,
          })),
        },
        correcciones: [],
        issued_by: user.id,
        issued_at: new Date().toISOString(),
      })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'EMISION_JUICIO', 'in_progress', user);
    await this.auditLogs.log({
      user_id: user.id, action: 'PRECALIFICACION_EMITIDA', entity: 'process_precalificaciones', entityid: data.id,
      metadata: { process_id: processId, puntaje: cedula.puntaje_obtenido, juicio_sugerido: cedula.juicio_sugerido },
    });
    return data;
  }

  async corregirReactivo(processId: string, dto: CorregirReactivoDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluadorAsignado(process, user);
    if (await this.juicioEmitido(processId)) throw new ConflictException('El juicio ya se emitió; la evaluación ya no se puede modificar.');

    const { data: precal } = await this.supabase.admin
      .from('process_precalificaciones').select('*').eq('process_id', processId).maybeSingle();
    if (!precal) throw new ConflictException('Emite primero la pre-calificación.');

    const motivo = dto.motivo.trim();
    if (motivo.length < 5) throw new ConflictException('Indica el motivo de la corrección.');

    const fila = await this.filaDeReactivo(processId, dto.reactivo_id);
    const antes = { respuesta: fila.respuesta, observaciones: fila.observaciones ?? null, modalidad: fila.modalidad ?? null };
    const despues = {
      respuesta: dto.respuesta ?? antes.respuesta,
      observaciones: dto.observaciones !== undefined ? dto.observaciones || null : antes.observaciones,
      modalidad: dto.modalidad ?? antes.modalidad,
    };
    if (JSON.stringify(antes) === JSON.stringify(despues)) throw new ConflictException('La corrección no cambia nada del reactivo.');

    const ahora = new Date().toISOString();
    const { error } = await this.supabase.admin
      .from('evaluation_reactivos').update({ ...despues, evaluated_by: user.id, evaluated_at: ahora }).eq('id', fila.id);
    if (error) throw new ConflictException(error.message);

    const { data: reactivo } = await this.supabase.admin
      .from('reactivos').select('codigo_reactivo').eq('id', dto.reactivo_id).maybeSingle();
    const correccion = { reactivo_id: dto.reactivo_id, codigo: reactivo?.codigo_reactivo ?? null, antes, despues, motivo, corrected_by: user.id, corrected_at: ahora };
    const { data, error: errHistorial } = await this.supabase.admin
      .from('process_precalificaciones')
      .update({ correcciones: [...(precal.correcciones ?? []), correccion] })
      .eq('id', precal.id).select('*').single();
    if (errHistorial) throw new ConflictException(errHistorial.message);

    await this.auditLogs.log({
      user_id: user.id, action: 'PRECALIFICACION_CORREGIDA', entity: 'process_precalificaciones', entityid: precal.id,
      old_data: antes, metadata: { process_id: processId, reactivo_id: dto.reactivo_id, despues, motivo },
    });
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  DOCUMENTOS DEL CANDIDATO — consulta del evaluador del expediente
  // ════════════════════════════════════════════════════════════════════════

  async getCandidateFiles(processId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    const { data: participante } = await this.supabase.admin
      .from('participants').select('user_id').eq('id', process.participant_id).maybeSingle();
    const [{ data: documentos }, { data: ficha }] = await Promise.all([
      this.supabase.admin.from('documents')
        .select('id, type, file_name, status, uploaded_at').eq('participant_id', process.participant_id).order('uploaded_at', { ascending: false }),
      participante?.user_id
        ? this.supabase.admin.from('fichas_registro')
            .select('id, status, estandar_codigo, estandar_nombre, submitted_at').eq('user_id', participante.user_id).eq('estandar_id', process.estandar_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    await this.auditLogs.log({
      user_id: user.id, action: 'CANDIDATE_FILES_VIEWED', entity: 'certification_processes', entityid: processId,
      metadata: { participant_id: process.participant_id },
    });
    return { documentos: documentos ?? [], ficha: ficha ?? null };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  9) EMISIÓN DE JUICIO — solo el EVALUADOR asignado (ni siquiera ADMIN)
  // ════════════════════════════════════════════════════════════════════════

  async emitJudgment(processId: string, dto: EmitJudgmentDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    if (user.role !== 'EVALUADOR' || process.evaluator_id !== user.id) {
      throw new ForbiddenException('Solo el evaluador asignado puede emitir el juicio de este proceso.');
    }
    const { data: juicioPrevio } = await this.supabase.admin
      .from('process_judgments').select('process_id').eq('process_id', processId).maybeSingle();
    if (juicioPrevio) throw new ConflictException('El juicio de este expediente ya se emitió.');

    const { data: precalificacion } = await this.supabase.admin
      .from('process_precalificaciones').select('id').eq('process_id', processId).maybeSingle();
    if (!precalificacion) throw new ConflictException('Emite primero la pre-calificación.');

    const { data: plan } = await this.supabase.admin
      .from('evaluation_plans').select('planned_start, criteria').eq('process_id', processId).maybeSingle();
    const errorFecha = errorJuicioAntesDeEvaluacion((plan?.criteria as any)?.evaluacion?.fecha ?? plan?.planned_start, hoyMexico());
    if (errorFecha) throw new ConflictException(errorFecha);

    // IEC, sección VI: el juicio resulta de la regla, no de una elección libre.
    const calculo = await this.computeCedula(processId, process.estandar_id);
    if (calculo.juicio_sugerido && calculo.juicio_sugerido !== dto.result) {
      throw new ConflictException(`El juicio no coincide con el resultado del instrumento (${calculo.puntaje_obtenido} de ${calculo.puntaje_minimo} mínimo).`);
    }

    if (dto.result === 'competente') {
      const { ready, missing } = await this.checkReadinessForCompetente(processId);
      if (!ready) {
        throw new ConflictException(
          `No se puede emitir COMPETENTE: faltan requisitos obligatorios — ${missing.join(' | ')}`,
        );
      }
    }

    // La cédula de evaluación se genera aquí con el resultado del instrumento.
    const cedula = await this.closeCedula(processId, {
      observations: dto.observations,
      mejores_practicas: dto.mejores_practicas,
      recomendaciones: dto.recomendaciones,
      incidencias: dto.incidencias,
      evaluator_signature: dto.evaluator_signature,
    }, user);
    const finalScore = dto.final_score ?? Number((cedula?.data as any)?.puntaje_obtenido ?? 0);

    const { data, error } = await this.supabase.admin
      .from('process_judgments')
      .upsert({
        process_id: processId,
        result: dto.result,
        final_score: finalScore,
        observations: dto.observations ?? null,
        issued_at: new Date().toISOString(),
        issued_by: user.id,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'EMISION_JUICIO', 'completed', user, dto.observations);
    await this.processes.advanceStatus(processId, dto.result === 'competente' ? 'DICTAMEN' : 'AUN_NO_COMPETENTE', user, {
      completed_at: dto.result === 'aun_no_competente' ? new Date().toISOString() : null,
    });

    return data;
  }

  async getJudgment(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data } = await this.supabase.admin
      .from('process_judgments').select('*').eq('process_id', processId).maybeSingle();
    return data ?? null;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  10) PRESENTACIÓN DE RESULTADOS — EVALUADOR
  // ════════════════════════════════════════════════════════════════════════

  async presentResults(processId: string, dto: PresentResultsDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    const { data: judgment } = await this.supabase.admin
      .from('process_judgments').select('result').eq('process_id', processId).maybeSingle();
    if (!judgment) {
      throw new ConflictException('No se pueden presentar resultados: el juicio aún no ha sido emitido.');
    }
    const { data: presentada } = await this.supabase.admin
      .from('results_presentations').select('participant_accepted').eq('process_id', processId).maybeSingle();
    if (presentada?.participant_accepted !== null && presentada?.participant_accepted !== undefined) {
      throw new ConflictException('El candidato ya respondió a estos resultados.');
    }

    const answered = dto.participant_accepted !== undefined;
    const { data, error } = await this.supabase.admin
      .from('results_presentations')
      .upsert({
        process_id: processId,
        presented_at: new Date().toISOString(),
        presented_by: user.id,
        participant_accepted: answered ? dto.participant_accepted : null,
        observations: dto.observations ?? null,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    // Sin respuesta del candidato, la etapa queda abierta para que él
    // revise su cédula y manifieste su conformidad desde su expediente.
    await this.markStage(processId, 'PRESENTACION_RESULTADOS', answered ? 'completed' : 'in_progress', user, dto.observations);
    if (answered && process.status === 'DICTAMEN') {
      await this.processes.advanceStatus(processId, 'RESULTADOS', user);
    }
    await this.enableStageForCandidate(processId, 'PRESENTACION_RESULTADOS');
    await this.notifyCandidate(process, 'Resultados disponibles', 'Tu evaluador te presentó tus resultados. Revisa tu cédula y responde la encuesta.');
    return data;
  }

  /** El candidato revisa su cédula, dice si está de acuerdo, comenta y responde la encuesta. */
  async respondResults(processId: string, dto: RespondResultsDto, user: JwtUser, origen: OrigenFirma = {}) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'PRESENTACION_RESULTADOS', user);

    const { data: presentation } = await this.supabase.admin
      .from('results_presentations').select('*').eq('process_id', processId).maybeSingle();
    if (!presentation?.presented_at) {
      throw new ConflictException('Tu evaluador aún no te presenta tus resultados.');
    }
    if (presentation.participant_accepted !== null && presentation.participant_accepted !== undefined) {
      throw new ConflictException('Ya registraste tu conformidad con el juicio.');
    }
    // QA-0144: la inconformidad necesita motivo; sin él la administración no tiene qué revisar.
    if (!dto.accepted && (dto.comments?.trim().length ?? 0) < 10) {
      throw new ConflictException('Explica en qué no estás de acuerdo con el juicio (al menos 10 caracteres).');
    }

    const { data: surveyDef } = await this.supabase.admin
      .from('survey_definitions').select('id, questions').eq('code', 'ENCUESTA_SATISFACCION').maybeSingle();
    const faltantes = ((surveyDef?.questions ?? []) as { key: string }[]).filter((q) => !dto.survey?.[q.key]);
    if (surveyDef && faltantes.length) {
      throw new ConflictException('Responde todas las preguntas de la encuesta de satisfacción.');
    }
    const errorFirma = surveyDef ? errorFirmaEncuesta(dto.survey_firma, dto.survey_fecha, hoyMexico()) : null;
    if (errorFirma) throw new ConflictException(errorFirma);
    if (!esFirmaDibujada(dto.firma_instrumento)) throw new ConflictException('Firma el Instrumento de Evaluación en su recuadro.');
    if (!esFirmaDibujada(dto.firma_cedula)) throw new ConflictException('Firma la Cédula de Evaluación en su recuadro.');
    // Cada documento lleva su propio trazo; la cédula ya no cambia después del juicio, ahí se guardan ambos.
    const { data: cedulaActual } = await this.supabase.admin
      .from('evaluation_cedulas').select('data').eq('process_id', processId).maybeSingle();
    if (!cedulaActual) throw new ConflictException('La cédula de evaluación todavía no se genera.');
    const { error: firmaErr } = await this.supabase.admin.from('evaluation_cedulas')
      .update({ data: { ...(cedulaActual.data ?? {}), firma_candidato_instrumento: firmaDe(dto.firma_instrumento, origen), firma_candidato_cedula: firmaDe(dto.firma_cedula, origen) } })
      .eq('process_id', processId);
    if (firmaErr) throw new ConflictException(firmaErr.message);

    const { data, error } = await this.supabase.admin
      .from('results_presentations')
      .update({
        participant_accepted: dto.accepted,
        observations: [presentation.observations, dto.comments ? `Comentarios del candidato: ${dto.comments}` : null]
          .filter(Boolean).join('\n') || null,
      })
      .eq('process_id', processId)
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    if (surveyDef && dto.survey) {
      const { error: surveyErr } = await this.supabase.admin.from('survey_responses').insert({
        process_id: processId,
        survey_definition_id: surveyDef.id,
        respondent_user_id: user.id,
        responses: dto.survey,
        fecha_respuesta: dto.survey_fecha?.slice(0, 10) ?? hoyMexico(),
        firma: dto.survey_firma,
      });
      if (surveyErr) throw new ConflictException(surveyErr.message);
      await this.markStageIfPresent(processId, 'ENCUESTA_SATISFACCION', 'completed', user);
    }

    await this.notifyEvaluator(process,
      dto.accepted ? 'Resultados respondidos' : 'Candidato no conforme con su juicio',
      dto.accepted
        ? `El candidato del expediente ${process.folio} respondió a sus resultados.`
        : `El candidato del expediente ${process.folio} no está de acuerdo con su juicio. La administración lo revisará al ratificar.`,
      'PRESENTACION_RESULTADOS');
    if (!dto.accepted) {
      await this.notifications.notifyAdmins({
        type: 'JUICIO_NO_CONFORME',
        title: 'Candidato no conforme con su juicio',
        message: `El candidato del expediente ${process.folio} no está de acuerdo con su juicio. Tenlo en cuenta al revisar el expediente.`,
        payload: { process_id: processId, comments: dto.comments ?? null },
      });
    }

    await this.markStage(processId, 'PRESENTACION_RESULTADOS', 'completed', user, dto.comments);
    if (process.status === 'DICTAMEN') {
      await this.processes.advanceStatus(processId, 'RESULTADOS', user);
    }
    return data;
  }

  async getResultsPresentation(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data } = await this.supabase.admin
      .from('results_presentations').select('*').eq('process_id', processId).maybeSingle();
    return data ?? null;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  12/13) ENCUESTAS — CANDIDATO
  // ════════════════════════════════════════════════════════════════════════

  /** Preguntas de una encuesta, para que la pantalla no las tenga fijas. */
  async getSurveyDefinition(processId: string, code: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data, error } = await this.supabase.admin
      .from('survey_definitions').select('code, name, description, questions').eq('code', code).eq('is_active', true).maybeSingle();
    if (error) throw new ConflictException(error.message);
    if (!data) throw new NotFoundException('Encuesta no encontrada o inactiva.');
    return data;
  }

  async submitSurvey(processId: string, dto: SubmitSurveyDto, user: JwtUser) {
    const process = await this.processes.getOpenProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    // Como las demás acciones del candidato: no en una etapa que su evaluador aún no le habilita.
    await this.processes.assertStageUnlockedForCandidate(processId, dto.survey_code, user);

    const { data: survey, error: surveyErr } = await this.supabase.admin
      .from('survey_definitions').select('id, questions').eq('code', dto.survey_code).eq('is_active', true).single();
    if (surveyErr || !survey) throw new NotFoundException('Encuesta no encontrada o inactiva.');

    const { data: previa } = await this.supabase.admin
      .from('survey_responses').select('id').eq('process_id', processId).eq('survey_definition_id', survey.id).limit(1);
    if (previa?.length) throw new ConflictException('Ya respondiste esta encuesta.');
    if (((survey.questions ?? []) as { key: string }[]).some((q) => !dto.responses?.[q.key])) {
      throw new ConflictException('Responde todas las preguntas de la encuesta.');
    }
    const errorFirma = errorFirmaEncuesta(dto.firma, dto.fecha_respuesta, hoyMexico());
    if (errorFirma) throw new ConflictException(errorFirma);

    // La encuesta 2 trata sobre la entrega, así que se abre al entregar el certificado.
    if (dto.survey_code === 'ENCUESTA_PROCESO_CERTIFICACION') {
      const { data: tramite } = await this.supabase.admin
        .from('certificate_requests').select('tramite_estado').eq('process_id', processId).maybeSingle();
      if (tramite?.tramite_estado !== 'entregado') {
        throw new ConflictException('Esta encuesta se responde cuando recibes tu certificado.');
      }
    }

    const { data, error } = await this.supabase.admin
      .from('survey_responses')
      .insert({
        process_id: processId,
        survey_definition_id: survey.id,
        respondent_user_id: user.id,
        responses: dto.responses,
        fecha_respuesta: dto.fecha_respuesta?.slice(0, 10) ?? hoyMexico(),
        firma: dto.firma,
      })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStageIfPresent(processId, dto.survey_code, 'completed', user);
    if (dto.survey_code === 'ENCUESTA_PROCESO_CERTIFICACION' && process.status === 'EMISION') {
      await this.processes.closeProcess(processId, user);
    }
    return data;
  }

  private async getProcessSurveyResponse(processId: string) {
    const { data: survey } = await this.supabase.admin
      .from('survey_definitions').select('id, questions').eq('code', PROCESS_SURVEY_CODE).maybeSingle();
    if (!survey) throw new NotFoundException('Encuesta no encontrada.');
    const { data: response } = await this.supabase.admin
      .from('survey_responses').select('*').eq('process_id', processId).eq('survey_definition_id', survey.id).maybeSingle();
    if (!response) throw new ConflictException('El candidato aún no responde esta encuesta.');
    return { survey, response };
  }

  /** El administrador autoriza una corrección de la encuesta 2. Nunca cambia las respuestas él mismo. */
  async allowSurveyCorrection(processId: string, user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) throw new ForbiddenException('Solo un administrador puede autorizar la corrección.');
    await this.processes.getProcessRaw(processId);
    const { response } = await this.getProcessSurveyResponse(processId);
    const { data, error } = await this.supabase.admin
      .from('survey_responses').update({ edit_enabled: true }).eq('id', response.id).select('*').single();
    if (error) throw new ConflictException(error.message);
    await this.auditLogs.log({
      user_id: user.id, action: 'SURVEY_CORRECTION_ALLOWED', entity: 'survey_responses', entityid: response.id, metadata: { process_id: processId },
    });
    return data;
  }

  /** Solo el candidato corrige. No cambia el estado del expediente, así que sirve aunque ya esté cerrado. */
  async correctSurvey(processId: string, dto: CorrectSurveyDto, user: JwtUser) {
    if (user.role !== 'CANDIDATO') throw new ForbiddenException('Solo el candidato corrige su encuesta.');
    const process = await this.processes.getProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, PROCESS_SURVEY_CODE, user);

    const { survey, response } = await this.getProcessSurveyResponse(processId);
    if (!response.edit_enabled) throw new ConflictException('La corrección de esta encuesta no está autorizada.');
    if (((survey.questions ?? []) as { key: string }[]).some((q) => !dto.responses?.[q.key])) {
      throw new ConflictException('Responde todas las preguntas de la encuesta.');
    }
    const errorFirma = errorFirmaEncuesta(dto.firma, dto.fecha_respuesta, hoyMexico());
    if (errorFirma) throw new ConflictException(errorFirma);

    const { data, error } = await this.supabase.admin
      .from('survey_responses')
      .update(aplicarCorreccion(response, { ...dto, fecha_respuesta: dto.fecha_respuesta.slice(0, 10) }, user.id, new Date().toISOString()))
      .eq('id', response.id)
      .eq('edit_enabled', true)
      .select('*')
      .maybeSingle();
    if (error) throw new ConflictException(error.message);
    if (!data) throw new ConflictException('La corrección ya se había guardado.');
    await this.auditLogs.log({
      user_id: user.id, action: 'SURVEY_CORRECTED', entity: 'survey_responses', entityid: response.id, metadata: { process_id: processId },
    });
    return data;
  }

  /** El administrador cierra el expediente si el candidato ya no responde la encuesta 2. */
  async closeWithoutSurvey(processId: string, user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) throw new ForbiddenException('Solo un administrador puede cerrar el expediente.');
    const process = await this.processes.getProcessRaw(processId);
    if (process.status !== 'EMISION') throw new ConflictException('El expediente se cierra después de entregar el certificado.');
    return this.processes.closeProcess(processId, user);
  }

  async getSurveyResponses(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    // Las encuestas opinan sobre el evaluador y llevan la firma del candidato.
    if (user.role === 'EVALUADOR') throw new ForbiddenException('No tienes permisos para ver estas respuestas.');
    const { data } = await this.supabase.admin
      .from('survey_responses').select('*, survey_definitions ( code, name )').eq('process_id', processId);
    return data ?? [];
  }
}
