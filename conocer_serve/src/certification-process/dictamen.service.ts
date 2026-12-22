import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CertificationsService } from '../certifications/certifications.service';
import { CertificationProcessService, JwtUser } from './certification-process.service';
import { StagesService } from './stages.service';
import { DictamenDecisionDto, ReposicionDto } from './dto/dictamen.dto';
import { ADMIN_ROLES } from '../common/roles';
import { faltaFuncion } from '../common/red';
import { canTransition } from './process-rules';

const ENTITY = 'process_dictamenes';
/** Etapas que se vuelven a hacer cuando no se ratifica el juicio y se repone el proceso. */
const REPOSITION_STAGES = [
  'PLAN_EVALUACION', 'PREPARACION_EVALUACION', 'RECOPILACION_EVIDENCIAS', 'INSTRUMENTO_EVALUACION',
  'CEDULA_EVALUACION', 'EMISION_JUICIO', 'PRESENTACION_RESULTADOS', 'ENCUESTA_SATISFACCION', 'RATIFICACION_DICTAMEN',
];

/**
 * Ratificación del juicio (notas del Plan de Evaluación y de la Cédula): un administrador revisa que el
 * evaluador trabajó en apego a la normatividad. Si ratifica, procede el trámite;
 * si no, el proceso se repone al candidato, sin costo y con un evaluador distinto.
 */
@Injectable()
export class DictamenService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly notifications: NotificationsService,
    private readonly certifications: CertificationsService,
    private readonly processes: CertificationProcessService,
    private readonly stages: StagesService,
  ) {}

  /** Expedientes con resultados ya respondidos por el candidato y sin dictamen vigente. */
  async listPending(user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('No tienes permisos para esta acción.');
    }
    const { data: procesos, error } = await this.supabase.admin
      .from('certification_processes')
      .select('*, estandares ( codigo, nombre ), participants ( full_name, email ), users:evaluator_id ( full_name )')
      .in('status', ['RESULTADOS', 'AUN_NO_COMPETENTE'])
      .order('created_at', { ascending: true });
    if (error) throw new ConflictException(error.message);
    const ids = (procesos ?? []).map((p: { id: string }) => p.id);
    if (!ids.length) return [];

    const [{ data: resultados }, { data: dictamenes }, { data: juicios }] = await Promise.all([
      this.supabase.admin.from('results_presentations').select('process_id, participant_accepted').in('process_id', ids),
      this.supabase.admin.from('process_dictamenes').select('process_id, decision').eq('vigente', true).in('process_id', ids),
      this.supabase.admin.from('process_judgments').select('process_id, result').in('process_id', ids),
    ]);
    const conformidad = new Map((resultados ?? []).map((r: any) => [r.process_id, r.participant_accepted]));
    const decisionDe = new Map((dictamenes ?? []).map((d: any) => [d.process_id, d.decision]));
    const juicioDe = new Map((juicios ?? []).map((j: any) => [j.process_id, j.result]));

    // QA-0086: los no ratificados siguen aquí (marcados) hasta reponerse; antes desaparecían de toda bandeja.
    return (procesos ?? [])
      .filter((p: any) => decisionDe.get(p.id) !== 'ratificado' && conformidad.get(p.id) !== null && conformidad.get(p.id) !== undefined)
      .map((p: any) => ({
        ...p, participant_accepted: conformidad.get(p.id), judgment_result: juicioDe.get(p.id) ?? null,
        pendiente_reposicion: decisionDe.get(p.id) === 'no_ratificado',
      }));
  }

  /** Dictamen vigente e historial; el candidato solo ve la decisión vigente. */
  async get(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data, error } = await this.supabase.admin
      .from('process_dictamenes').select('*').eq('process_id', processId).order('decided_at', { ascending: false });
    if (error) throw new ConflictException(error.message);
    const rows = data ?? [];
    const vigente = rows.find((r: { vigente: boolean }) => r.vigente) ?? null;
    if (user.role === 'CANDIDATO') {
      return { vigente: vigente ? { decision: vigente.decision, decided_at: vigente.decided_at } : null, historial: [] };
    }
    return { vigente, historial: rows };
  }

  async decide(processId: string, dto: DictamenDecisionDto, user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Solo un administrador puede ratificar el juicio.');
    }
    const process = await this.processes.getProcessRaw(processId);
    if (['CIERRE', 'CANCELADO'].includes(process.status)) throw new ConflictException('Este expediente está cerrado o cancelado.');

    const [{ data: judgment }, { data: results }, { data: vigente }] = await Promise.all([
      this.supabase.admin.from('process_judgments').select('result').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('results_presentations').select('participant_accepted').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('process_dictamenes').select('id').eq('process_id', processId).eq('vigente', true).limit(1),
    ]);
    if (!judgment) throw new ConflictException('El evaluador aún no emite el juicio.');
    if (results?.participant_accepted === null || results?.participant_accepted === undefined) {
      throw new ConflictException('El candidato aún no recibe sus resultados.');
    }
    if (vigente?.length) throw new ConflictException('Este expediente ya tiene un dictamen vigente.');
    if (dto.decision === 'no_ratificado' && !dto.notas?.trim()) {
      throw new ConflictException('Indica por qué no se ratifica el juicio.');
    }
    // QA-0083: sin otro evaluador calificado la reposición es imposible y el expediente quedaba sin salida.
    if (dto.decision === 'no_ratificado') {
      const otros = (await this.certifications.getQualifiedEvaluators(process.estandar_id))
        .filter((e) => e.evaluator_id !== process.evaluator_id);
      if (!otros.length) {
        throw new ConflictException(
          'No hay otro evaluador calificado en este estándar para reponer el proceso. Acredita a otro evaluador (Usuarios → Certificaciones) antes de no ratificar.',
        );
      }
    }

    const { data, error } = await this.supabase.admin
      .from('process_dictamenes')
      .insert({
        process_id: processId,
        decision: dto.decision,
        notas: dto.notas?.trim() || null,
        evaluator_id: process.evaluator_id,
        judgment_result: judgment.result,
        decided_by: user.id,
      })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.stages.markStage(processId, 'RATIFICACION_DICTAMEN', dto.decision === 'ratificado' ? 'completed' : 'in_progress', user, dto.notas);
    await this.stages.enableStageForCandidate(processId, 'RATIFICACION_DICTAMEN');
    await this.auditLogs.log({
      user_id: user.id, action: dto.decision === 'ratificado' ? 'JUICIO_RATIFICADO' : 'JUICIO_NO_RATIFICADO',
      entity: ENTITY, entityid: data.id, metadata: { process_id: processId, judgment_result: judgment.result },
    });
    await this.notifications.notifyUser(process.evaluator_id, {
      type: 'PROCESO',
      title: dto.decision === 'ratificado' ? 'Juicio ratificado' : 'Juicio no ratificado',
      message: `Expediente ${process.folio}: la administración ${dto.decision === 'ratificado' ? 'ratificó' : 'no ratificó'} tu juicio.`,
      payload: { process_id: processId },
    });
    const { data: participante } = await this.supabase.admin
      .from('participants').select('user_id').eq('id', process.participant_id).maybeSingle();
    if (participante?.user_id) {
      await this.notifications.notifyUser(participante.user_id, {
        type: 'PROCESO',
        title: 'Revisión de tu juicio',
        message: dto.decision === 'ratificado'
          ? 'La administración ratificó tu juicio.'
          : 'Tu proceso se repondrá sin costo y con un evaluador distinto.',
        payload: { process_id: processId },
      });
    }
    await this.notifications.notifyAdmins({
      type: 'DICTAMEN_EMITIDO',
      title: dto.decision === 'ratificado' ? 'Juicio ratificado' : 'Juicio no ratificado: reponer proceso',
      message: dto.decision === 'ratificado'
        ? `Se ratificó el juicio del expediente ${process.folio}.`
        : `No se ratificó el juicio del expediente ${process.folio}. Asigna otro evaluador para reponer el proceso.`,
      payload: { process_id: processId, decision: dto.decision },
    });
    return data;
  }

  /** Repone la evaluación sin costo y con un evaluador distinto. El diagnóstico y la carta se conservan. */
  async reponer(processId: string, dto: ReposicionDto, user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) throw new ForbiddenException('Solo un administrador puede asignar la reposición.');
    const process = await this.processes.getProcessRaw(processId);

    const { data: dictamen } = await this.supabase.admin
      .from('process_dictamenes').select('*').eq('process_id', processId).eq('vigente', true)
      .order('decided_at', { ascending: false }).limit(1).maybeSingle();
    if (dictamen?.decision !== 'no_ratificado') {
      throw new ConflictException('Solo se repone un proceso cuyo juicio no fue ratificado.');
    }
    if (dto.evaluator_id === process.evaluator_id) {
      throw new ConflictException('La reposición debe hacerla un evaluador distinto.');
    }
    await this.certifications.assertEvaluatorQualified(dto.evaluator_id, process.estandar_id);
    await this.processes.exigirEvaluadorAjeno(process.participant_id, dto.evaluator_id);
    if (process.status !== 'DIAGNOSTICO' && !canTransition(process.status, 'DIAGNOSTICO')) {
      throw new ConflictException(`El proceso no puede pasar de ${process.status} a DIAGNOSTICO.`);
    }

    // Todo o nada en Postgres (supabase_integridad.sql). Si la función aún no
    // existe, se hace paso a paso como antes.
    const { error: rpcErr } = typeof this.supabase.admin?.rpc === 'function'
      ? await this.supabase.admin.rpc('reponer_proceso', {
          p_process: processId, p_dictamen: dictamen.id, p_evaluador: dto.evaluator_id, p_etapas: REPOSITION_STAGES,
        })
      : { error: { code: '42883', message: 'function does not exist' } };
    if (rpcErr && !faltaFuncion(rpcErr)) throw new ConflictException(`No se pudo reponer el proceso: ${rpcErr.message}`);
    if (!rpcErr) {
      await this.auditLogs.log({
        user_id: user.id, action: 'CERTIFICATION_PROCESS_STATUS_CHANGED', entity: ENTITY, entityid: processId,
        old_data: { status: process.status }, metadata: { status: 'DIAGNOSTICO' },
      });
      await this.auditLogs.log({
        user_id: user.id, action: 'PROCESO_REPUESTO', entity: ENTITY, entityid: dictamen.id,
        old_data: { evaluator_id: process.evaluator_id }, metadata: { process_id: processId, evaluator_id: dto.evaluator_id, atomico: true },
      });
      return this.processes.getOne(processId, user);
    }

    // Se conserva lo evaluado en el dictamen que ordenó reponer, antes de borrarlo.
    const tablas = ['evaluation_plans', 'evaluation_reactivos', 'process_precalificaciones', 'evaluation_cedulas', 'process_judgments', 'results_presentations', 'survey_responses'];
    const copias = await Promise.all(
      tablas.map((t) => this.supabase.admin.from(t).select('*').eq('process_id', processId)),
    );
    const snapshot = Object.fromEntries(tablas.map((t, i) => [t, copias[i].data ?? []]));
    const { error: snapErr } = await this.supabase.admin
      .from('process_dictamenes').update({ snapshot, vigente: false }).eq('id', dictamen.id);
    if (snapErr) throw new ConflictException(snapErr.message);

    for (const t of tablas) {
      const { error } = await this.supabase.admin.from(t).delete().eq('process_id', processId);
      if (error) throw new ConflictException(`No se pudo reiniciar ${t}: ${error.message}`);
    }
    const { error: stagesErr } = await this.supabase.admin
      .from('certification_process_stages')
      .update({ status: 'pending', started_at: null, completed_at: null, completed_by: null, notes: null, metadata: {} })
      .eq('process_id', processId)
      .in('stage_code', REPOSITION_STAGES);
    if (stagesErr) throw new ConflictException(stagesErr.message);
    // El evaluador nuevo revisa de nuevo los productos entregados.
    await this.supabase.admin.from('evidences').update({ status: 'pendiente' })
      .eq('process_id', processId).neq('evidence_type', 'diagnostico').neq('evidence_type', 'documento_firmado');

    const { error: evalErr } = await this.supabase.admin
      .from('certification_processes').update({ evaluator_id: dto.evaluator_id, completed_at: null }).eq('id', processId);
    if (evalErr) throw new ConflictException(evalErr.message);

    await this.processes.advanceStatus(processId, 'DIAGNOSTICO', user);
    await this.auditLogs.log({
      user_id: user.id, action: 'PROCESO_REPUESTO', entity: ENTITY, entityid: dictamen.id,
      old_data: { evaluator_id: process.evaluator_id }, metadata: { process_id: processId, evaluator_id: dto.evaluator_id },
    });
    return this.processes.getOne(processId, user);
  }
}
