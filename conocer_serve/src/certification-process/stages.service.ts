import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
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

const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN'];

/** Criterio de evaluación del código de reactivo: "1.1/5-D1E1" → "D1E1". */
export function criterioDe(codigo: string): string {
  const idx = codigo.lastIndexOf('-');
  return (idx >= 0 ? codigo.slice(idx + 1) : codigo).trim();
}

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
  'modality', 'answers', 'auto_score', 'max_auto_score', 'candidate_signature', 'submitted_at',
];

@Injectable()
export class StagesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly processes: CertificationProcessService,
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
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
    if (ALWAYS_VISIBLE_STAGES.includes(stageCode) && !enabled) {
      throw new ConflictException('"Derechos y obligaciones" siempre está visible para el candidato.');
    }

    const stage = await this.getStageRow(processId, stageCode);
    const { data, error } = await this.supabase.admin
      .from('certification_process_stages')
      .update({ metadata: { ...(stage.metadata ?? {}), candidate_enabled: enabled } })
      .eq('id', stage.id)
      .select('*')
      .single();
    if (error || !data) throw new ConflictException('No se pudo actualizar la etapa.');
    return data;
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

  // ════════════════════════════════════════════════════════════════════════
  //  1) RECIBO DE DERECHOS Y OBLIGACIONES — CANDIDATO
  // ════════════════════════════════════════════════════════════════════════

  async getRights(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data } = await this.supabase.admin
      .from('process_rights_obligations').select('*').eq('process_id', processId).maybeSingle();
    return data ?? { process_id: processId, accepted: false, content: {} };
  }

  async acceptRights(processId: string, dto: AcceptRightsDto, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'DERECHOS_OBLIGACIONES', user);

    const now = new Date().toISOString();
    const { data, error } = await this.supabase.admin
      .from('process_rights_obligations')
      .upsert({
        process_id: processId,
        accepted: dto.accepted,
        content: dto.content ?? {},
        accepted_at: dto.accepted ? now : null,
        accepted_by: dto.accepted ? user.id : null,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'DERECHOS_OBLIGACIONES', dto.accepted ? 'completed' : 'in_progress', user);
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
    return data as { data: Record<string, unknown> } | null;
  }

  /**
   * Paso 1 — el evaluador elige la modalidad del diagnóstico. A partir de
   * aquí la UI se ramifica: presencial (el candidato sube foto del examen
   * físico) o en línea (el candidato lo contesta dentro de la app).
   */
  async startDiagnostic(processId: string, dto: StartDiagnosticDto, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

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

    const existing = await this.getDiagnosticRaw(processId);
    const { data, error } = await this.supabase.admin
      .from('diagnostics')
      .upsert({
        process_id: processId,
        data: { ...(existing?.data ?? {}), modality: dto.modality },
        applied_by: user.id,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'DIAGNOSTICO', 'in_progress', user);
    return data;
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
    const process = await this.processes.getProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'DIAGNOSTICO', user);

    const existing = await this.getDiagnosticRaw(processId);
    const modality = existing?.data?.['modality'];
    if (modality !== 'en_linea') {
      throw new ConflictException('Este diagnóstico no está configurado en modalidad "en línea".');
    }

    const { data: questions } = await this.supabase.admin
      .from('diagnostic_questions').select('*').eq('estandar_id', process.estandar_id);
    const byId = new Map((questions ?? []).map((q: any) => [q.id, q]));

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
      candidate_signature: dto.candidate_signature ?? existing?.data?.['candidate_signature'] ?? null,
      submitted_at: new Date().toISOString(),
    };

    const { data, error } = await this.supabase.admin
      .from('diagnostics')
      .upsert({ process_id: processId, data: newData }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'DIAGNOSTICO', 'in_progress', user, undefined, { submitted: true });
    return data;
  }

  /**
   * Paso 3 (final, ambas modalidades) — el evaluador revisa (foto o
   * respuestas), decide el resultado y cierra la etapa. Fusiona con lo que
   * ya había en `data` (modalidad, respuestas, firma del candidato) en vez
   * de reemplazarlo, para no perder el intento del candidato.
   */
  async saveDiagnostic(processId: string, dto: SaveDiagnosticDto, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    // El evaluador solo califica: no puede reescribir el intento del
    // candidato ni la calificación automática del examen.
    const evaluatorData = { ...(dto.data ?? {}) };
    for (const key of PROTECTED_DIAGNOSTIC_KEYS) delete evaluatorData[key];

    const existing = await this.getDiagnosticRaw(processId);
    const { data, error } = await this.supabase.admin
      .from('diagnostics')
      .upsert({
        process_id: processId,
        result: dto.result ?? null,
        observations: dto.observations ?? null,
        data: { ...(existing?.data ?? {}), ...evaluatorData },
        applied_at: new Date().toISOString(),
        applied_by: user.id,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStage(processId, 'DIAGNOSTICO', 'completed', user, dto.observations);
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
    const process = await this.processes.getProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'CARTA_COMPROMISO', user);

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
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    const { data, error } = await this.supabase.admin
      .from('evaluation_plans')
      .upsert({
        process_id: processId,
        planned_start: dto.planned_start ?? null,
        planned_end: dto.planned_end ?? null,
        location: dto.location ?? null,
        modality: dto.modality ?? null,
        criteria: dto.criteria ?? {},
        evaluator_id: process.evaluator_id,
        // El evaluador fija el plan; al confirmarlo queda acordado (ya no
        // pasa por aprobación del admin).
        status: dto.submit ? 'aprobado' : 'borrador',
        approved_at: dto.submit ? new Date().toISOString() : null,
        approved_by: dto.submit ? user.id : null,
        observations: dto.observations ?? null,
      }, { onConflict: 'process_id' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStageIfPresent(processId, 'PLAN_EVALUACION', dto.submit ? 'completed' : 'in_progress', user);
    await this.markStage(processId, 'PREPARACION_EVALUACION', dto.submit ? 'completed' : 'in_progress', user,
      dto.submit ? 'Plan de evaluación acordado.' : undefined);
    if (dto.submit && ['PREPARACION', 'DIAGNOSTICO'].includes(process.status)) {
      await this.processes.advanceStatus(processId, 'EVALUACION', user);
    }
    return data;
  }

  async reviewPlan(processId: string, dto: ReviewPlanDto, user: JwtUser) {
    this.processes.getProcessRaw(processId); // valida que exista
    if (!ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Solo un administrador puede aprobar o rechazar el plan de evaluación.');
    }
    const { data: current } = await this.supabase.admin
      .from('evaluation_plans').select('*').eq('process_id', processId).maybeSingle();
    if (!current) throw new NotFoundException('El evaluador aún no ha propuesto un plan de evaluación.');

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
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);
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
      .from('evidences').select('id, guia_id, status, file_name, created_at, uploaded_by').eq('process_id', processId);
    const evs = (evidences ?? []) as any[];
    return productos.map((g: any) => {
      const mine = evs.filter((e) => e.guia_id === g.id);
      return {
        guia_id: g.id,
        titulo: g.titulo,
        producto: g.producto || g.titulo,
        elemento: g.elemento ?? null,
        instrucciones: g.instrucciones ?? null,
        entregado: mine.length > 0,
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
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    const { data: evidences } = await this.supabase.admin
      .from('evidences').select('status').eq('process_id', processId);
    if ((evidences ?? []).some((e: { status: string }) => e.status === 'pendiente')) {
      throw new ConflictException('Hay evidencias pendientes de validar.');
    }

    const productos = await this.requiredProductsStatus(processId, process.estandar_id);
    const faltantes = productos.filter((p) => !p.entregado);
    if (faltantes.length) {
      throw new ConflictException(`Faltan productos por entregar: ${faltantes.map((p) => p.producto).join(', ')}.`);
    }

    const cedula = await this.computeCedula(processId, process.estandar_id);
    if (!cedula.reactivos_total) {
      throw new ConflictException('El estándar no tiene instrumento de evaluación configurado. Pide al administrador que lo capture.');
    }
    if (!cedula.completo) {
      throw new ConflictException(`Faltan ${cedula.reactivos_total - cedula.reactivos_contestados} reactivos por evaluar en el instrumento.`);
    }

    await this.markStageIfPresent(processId, 'INSTRUMENTO_EVALUACION', 'completed', user);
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
    const { data, error } = await this.supabase.admin
      .from('evaluation_reactivos')
      .select(`
        *,
        reactivos (
          id, codigo_reactivo, descripcion, peso, es_actitud_valor, orden,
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
    return rows;
  }

  async initInstrument(processId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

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

    if (toInsert.length) {
      const { error } = await this.supabase.admin.from('evaluation_reactivos').insert(toInsert);
      if (error) throw new ConflictException(error.message);
    }

    await this.markStageIfPresent(processId, 'INSTRUMENTO_EVALUACION', 'in_progress', user);
    const stage = await this.getStageRow(processId, 'RECOPILACION_EVIDENCIAS');
    if (stage.status === 'pending') await this.markStage(processId, 'RECOPILACION_EVIDENCIAS', 'in_progress', user);
    return { created: toInsert.length };
  }

  async bulkSaveReactivos(processId: string, dto: BulkReactivosDto, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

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
        evaluated_by: user.id,
        evaluated_at: now,
      }));
    const toUpdate = dto.records.filter((r) => existingMap.has(r.reactivo_id));

    if (toInsert.length) {
      const { error } = await this.supabase.admin.from('evaluation_reactivos').insert(toInsert);
      if (error) throw new ConflictException(error.message);
    }
    for (const r of toUpdate) {
      await this.supabase.admin
        .from('evaluation_reactivos')
        .update({ respuesta: r.respuesta ?? null, observaciones: r.observaciones ?? null, evaluated_by: user.id, evaluated_at: now })
        .eq('id', existingMap.get(r.reactivo_id));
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
    const [{ data: estandar }, { data: guias }, { data: answers }] = await Promise.all([
      this.supabase.admin.from('estandares').select('*').eq('id', estandarId).single(),
      this.supabase.admin.from('guias_observacion').select('*, reactivos ( * )')
        .eq('estandar_id', estandarId).eq('vigente', true).order('orden'),
      this.supabase.admin.from('evaluation_reactivos').select('reactivo_id, respuesta, observaciones').eq('process_id', processId),
    ]);
    const answerBy = new Map((answers ?? []).map((a: any) => [a.reactivo_id, a]));

    const reactivos: CedulaReactivo[] = [];
    for (const g of (guias ?? []) as any[]) {
      const rs = [...(g.reactivos ?? [])].sort((a: any, b: any) => (a.orden ?? 0) - (b.orden ?? 0));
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
          puntaje,
        });
      }
    }

    const puntajeMaximo = reactivos.filter((r) => !r.es_actitud_valor).reduce((s, r) => s + r.peso, 0);
    const penalizacion = reactivos.filter((r) => r.es_actitud_valor && r.respuesta === false).reduce((s, r) => s + r.peso, 0);
    const obtenido = reactivos.reduce((s, r) => s + r.puntaje, 0);
    const contestados = reactivos.filter((r) => r.respuesta !== null).length;

    const criterios = [...new Set(reactivos.map((r) => r.criterio))];
    const sinCubrir = criterios.filter((c) => !reactivos.some((r) => r.criterio === c && r.respuesta === true));

    const minimo = estandar?.puntaje_minimo != null ? Number(estandar.puntaje_minimo) : null;
    const completo = reactivos.length > 0 && contestados === reactivos.length;
    let juicio: CedulaCalculada['juicio_sugerido'] = null;
    if (completo && minimo != null) {
      juicio = obtenido >= minimo && sinCubrir.length === 0 ? 'competente' : 'aun_no_competente';
    }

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
          retroalimentacion: `Reforzar: ${r.descripcion.replace(/[,;.\s]+$/, '')}.`,
        })),
      reactivos,
    };
  }

  /** Guarda la cédula calculada (se llama al emitir el juicio). */
  async closeCedula(
    processId: string,
    dto: CloseCedulaDto & { mejores_practicas?: string; recomendaciones?: string; incidencias?: string },
    user: JwtUser,
  ) {
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    const cedula = await this.computeCedula(processId, process.estandar_id);
    if (!cedula.completo) {
      throw new ConflictException('No se puede cerrar la cédula: faltan reactivos por evaluar en el instrumento.');
    }
    const porcentaje = cedula.puntaje_maximo > 0
      ? round2((cedula.puntaje_obtenido / cedula.puntaje_maximo) * 100) : 0;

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
    if (!plan || !['aprobado', 'propuesto'].includes(plan.status)) missing.push('No se ha acordado el plan de evaluación.');

    const productos = await this.requiredProductsStatus(processId, process.estandar_id);
    const faltantes = productos.filter((p) => !p.entregado);
    if (faltantes.length) missing.push(`Faltan productos: ${faltantes.map((p) => p.producto).join(', ')}.`);

    const { data: evidences } = await this.supabase.admin
      .from('evidences').select('status').eq('process_id', processId);
    if ((evidences ?? []).some((e: { status: string }) => e.status === 'pendiente')) missing.push('Hay evidencias pendientes de validar.');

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
  //  9) EMISIÓN DE JUICIO — solo el EVALUADOR asignado (ni siquiera ADMIN)
  // ════════════════════════════════════════════════════════════════════════

  async emitJudgment(processId: string, dto: EmitJudgmentDto, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    if (user.role !== 'EVALUADOR' || process.evaluator_id !== user.id) {
      throw new ForbiddenException('Solo el evaluador asignado puede emitir el juicio de este proceso.');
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
    const process = await this.processes.getProcessForActor(processId, user);
    this.requireEvaluatorOrAdmin(process, user);

    const { data: judgment } = await this.supabase.admin
      .from('process_judgments').select('result').eq('process_id', processId).maybeSingle();
    if (!judgment) {
      throw new ConflictException('No se pueden presentar resultados: el juicio aún no ha sido emitido.');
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
    return data;
  }

  /** El candidato revisa su cédula, dice si está de acuerdo, comenta y responde la encuesta. */
  async respondResults(processId: string, dto: RespondResultsDto, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);
    await this.processes.assertStageUnlockedForCandidate(processId, 'PRESENTACION_RESULTADOS', user);

    const { data: presentation } = await this.supabase.admin
      .from('results_presentations').select('*').eq('process_id', processId).maybeSingle();
    if (!presentation?.presented_at) {
      throw new ConflictException('Tu evaluador aún no te presenta tus resultados.');
    }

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

    if (dto.survey && Object.keys(dto.survey).length) {
      const { data: survey } = await this.supabase.admin
        .from('survey_definitions').select('id').eq('code', 'ENCUESTA_SATISFACCION').maybeSingle();
      if (survey) {
        await this.supabase.admin.from('survey_responses').insert({
          process_id: processId,
          survey_definition_id: survey.id,
          respondent_user_id: user.id,
          responses: dto.survey,
        });
        await this.markStageIfPresent(processId, 'ENCUESTA_SATISFACCION', 'completed', user);
      }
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

  async submitSurvey(processId: string, dto: SubmitSurveyDto, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    await this.requireCandidateOwner(process, user);

    const { data: survey, error: surveyErr } = await this.supabase.admin
      .from('survey_definitions').select('id').eq('code', dto.survey_code).eq('is_active', true).single();
    if (surveyErr || !survey) throw new NotFoundException('Encuesta no encontrada o inactiva.');

    const { data, error } = await this.supabase.admin
      .from('survey_responses')
      .insert({
        process_id: processId,
        survey_definition_id: survey.id,
        respondent_user_id: user.id,
        responses: dto.responses,
      })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.markStageIfPresent(processId, dto.survey_code, 'completed', user);
    return data;
  }

  async getSurveyResponses(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data } = await this.supabase.admin
      .from('survey_responses').select('*, survey_definitions ( code, name )').eq('process_id', processId);
    return data ?? [];
  }
}
