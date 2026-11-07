import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException, Optional } from '@nestjs/common';
import * as crypto from 'crypto';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { ParticipantsService } from '../participants/participants.service';
import { CertificationsService } from '../certifications/certifications.service';
import { SolicitudesService } from '../solicitudes/solicitudes.service';
import { CreateProcessDto } from './dto/create-process.dto';
import { FormarGrupoDto } from './dto/formar-grupo.dto';
import { DeleteGroupDto } from './dto/delete-group.dto';
import { canTransition } from './process-rules';
import { ADMIN_ROLES, requireAdmin } from '../common/roles';
import { NotificationsService } from '../notifications/notifications.service';

export interface FormarGrupoResultItem {
  ficha_id: string;
  ok: boolean;
  process_id?: string;
  folio?: string;
  error?: string;
}

export type JwtUser = { id: string; role: string; email: string };

const ENTITY = 'certification_processes';
/** Etapas que el candidato ve siempre, sin permiso del evaluador. */
export const ALWAYS_VISIBLE_STAGES = ['DERECHOS_OBLIGACIONES'];

/**
 * Expediente formal del candidato (certification_processes +
 * certification_process_stages). Solo se crea cuando la solicitud ya está
 * APROBADA, tiene curso asignado, y el evaluador fue re-validado en backend
 * (nunca se confía en lo que ya se mostró en el frontend).
 */
@Injectable()
export class CertificationProcessService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly participants: ParticipantsService,
    private readonly certifications: CertificationsService,
    private readonly solicitudes: SolicitudesService,
    // Opcional para que el servicio también se construya sin ella (p. ej. en pruebas).
    @Optional() private readonly notifications?: NotificationsService,
  ) {}


  // ════════════════════════════════════════════════════════════════════════
  //  EVALUADORES CALIFICADOS (para la pantalla de selección)
  // ════════════════════════════════════════════════════════════════════════

  async getQualifiedEvaluators(estandarId: string, user: JwtUser) {
    requireAdmin(user);
    return this.certifications.getQualifiedEvaluators(estandarId);
  }

  // ════════════════════════════════════════════════════════════════════════
  //  CREAR EL PROCESO
  // ════════════════════════════════════════════════════════════════════════

  async create(dto: CreateProcessDto, user: JwtUser) {
    requireAdmin(user);

    const { data: application, error: appErr } = await this.supabase.admin
      .from('course_applications')
      .select('id, participant_id, estandar_id, course_id, group_id, status')
      .eq('id', dto.application_id)
      .single();
    if (appErr || !application) throw new NotFoundException('Solicitud no encontrada.');
    if (application.status !== 'aprobada') {
      throw new ConflictException('Solo una solicitud aprobada puede convertirse en proceso de certificación.');
    }
    if (!application.course_id) {
      throw new ConflictException('Primero debes preparar la solicitud con un curso (y grupo, si aplica).');
    }

    const { data: existingProcess } = await this.supabase.admin
      .from('certification_processes').select('id').eq('application_id', dto.application_id).maybeSingle();
    if (existingProcess) {
      throw new ConflictException('Esta solicitud ya tiene un proceso de certificación.');
    }

    // Re-validación server-side de la regla completa de evaluador calificado
    // — nunca confiar solo en lo que ya filtró el frontend.
    await this.certifications.assertEvaluatorQualified(dto.evaluator_id, application.estandar_id);

    const { data: estandar } = await this.supabase.admin
      .from('estandares').select('codigo, nombre').eq('id', application.estandar_id).single();

    const folio = await this.generateUniqueFolio(estandar?.codigo ?? 'PROC');

    const { data: process, error } = await this.supabase.admin
      .from('certification_processes')
      .insert({
        folio,
        application_id: application.id,
        participant_id: application.participant_id,
        estandar_id: application.estandar_id,
        course_id: application.course_id,
        group_id: application.group_id ?? null,
        evaluator_id: dto.evaluator_id,
        status: 'PREPARACION',
      })
      .select('*')
      .single();
    if (error || !process) throw new ConflictException(error?.message ?? 'No se pudo crear el proceso.');

    // Genera TODAS las etapas del catálogo — nunca se agregan/quitan después.
    const { data: catalog } = await this.supabase.admin
      .from('certification_stage_catalog')
      .select('code, stage_order')
      .eq('is_active', true)
      .order('stage_order', { ascending: true });

    if (catalog?.length) {
      const stageRows = catalog.map((s: { code: string }) => ({
        process_id: process.id,
        stage_code: s.code,
        status: 'pending',
      }));
      // La base puede haber creado ya etapas al insertar el proceso: solo se agregan las que falten.
      const { error: stagesErr } = await this.supabase.admin
        .from('certification_process_stages')
        .upsert(stageRows, { onConflict: 'process_id,stage_code', ignoreDuplicates: true });
      if (stagesErr) {
        // Sin etapas el expediente no se puede operar: no se deja a medias.
        await this.supabase.admin.from('certification_processes').delete().eq('id', process.id);
        throw new ConflictException(`No se pudieron crear las etapas del proceso: ${stagesErr.message}`);
      }
    }

    await this.auditLogs.log({
      user_id: user.id,
      action: 'EVALUADOR_ASIGNADO',
      entity: ENTITY,
      entityid: process.id,
      metadata: { evaluator_id: dto.evaluator_id, application_id: application.id },
    });
    await this.auditLogs.log({
      user_id: user.id,
      action: 'CERTIFICATION_PROCESS_CREADO',
      entity: ENTITY,
      entityid: process.id,
      metadata: { folio, estandar_id: application.estandar_id },
    });

    return this.getOne(process.id, user);
  }

  // ════════════════════════════════════════════════════════════════════════
  //  FORMAR GRUPO — acción compuesta del admin: a partir de fichas de
  //  registro ya validadas, crea/adopta la solicitud de cada candidato, la
  //  aprueba con el curso/grupo elegido y de inmediato le asigna el
  //  evaluador. Reemplaza abrir la solicitud de cada candidato una por una.
  // ════════════════════════════════════════════════════════════════════════

  async formarGrupo(dto: FormarGrupoDto, user: JwtUser): Promise<FormarGrupoResultItem[]> {
    requireAdmin(user);

    // Se valida una sola vez para todo el grupo — si el evaluador no
    // califica, no tiene sentido seguir candidato por candidato.
    await this.certifications.assertEvaluatorQualified(dto.evaluator_id, dto.estandar_id);

    const results: FormarGrupoResultItem[] = [];
    for (const fichaId of dto.ficha_ids) {
      try {
        const application = await this.solicitudes.createFromFicha(
          { ficha_id: fichaId, course_id: dto.course_id, group_id: dto.group_id },
          user,
        );
        const process = await this.create({ application_id: application.id, evaluator_id: dto.evaluator_id }, user);
        results.push({ ficha_id: fichaId, ok: true, process_id: process.id, folio: process.folio });
      } catch (err: any) {
        results.push({
          ficha_id: fichaId,
          ok: false,
          error: err?.message ?? 'No se pudo formar el grupo para esta ficha.',
        });
      }
    }
    // Un solo aviso al evaluador por grupo formado, con el total de candidatos nuevos.
    const nuevos = results.filter((x) => x.ok).length;
    if (nuevos) {
      const { data: est } = await this.supabase.admin.from('estandares').select('codigo, nombre').eq('id', dto.estandar_id).maybeSingle();
      await this.notifications?.notifyUser(dto.evaluator_id, {
        type: 'PROCESO',
        title: nuevos === 1 ? 'Tienes un candidato nuevo' : `Tienes ${nuevos} candidatos nuevos`,
        message: `La administración te asignó ${nuevos === 1 ? 'un candidato' : `${nuevos} candidatos`} de ${est?.codigo ?? 'un estándar'}${est?.nombre ? ' · ' + est.nombre : ''}. Revisa sus expedientes en Mis Procesos.`,
        payload: { tab: 'mis-procesos', process_ids: results.filter((x) => x.ok).map((x: any) => x.process_id) },
      });
    }
    return results;
  }

  /** Como getProcessForActor, para acciones que modifican: un expediente cerrado o cancelado ya no cambia. */
  async getOpenProcessForActor(id: string, user: JwtUser) {
    const process = await this.getProcessForActor(id, user);
    if (['CIERRE', 'CANCELADO'].includes(process.status)) {
      throw new ConflictException('Este expediente está cerrado o cancelado.');
    }
    return process;
  }

  /** Cierra el proceso (CIERRE) y marca la solicitud origen como completada. */
  async closeProcess(processId: string, user: JwtUser) {
    const process = await this.advanceStatus(processId, 'CIERRE', user, { completed_at: new Date().toISOString() });
    await this.solicitudes.markCompleted(process.application_id, user);
    return process;
  }

  /**
   * Cancela el proceso de un candidato dentro de un grupo (ADMIN) — para
   * deshacer una asignación hecha por error o dar de baja a un candidato
   * que ya no continuará. Libera también la solicitud origen (queda
   * 'cancelada'), por lo que el candidato vuelve a aparecer como disponible
   * para "Formar Grupo" en este estándar.
   */
  async cancelProcess(processId: string, user: JwtUser) {
    requireAdmin(user);
    const process = await this.getProcessRaw(processId);
    if (['CIERRE', 'CANCELADO'].includes(process.status)) {
      throw new ConflictException('Este proceso ya está cerrado o cancelado.');
    }
    const updated = await this.advanceStatus(processId, 'CANCELADO', user);
    await this.solicitudes.cancel(process.application_id, user);
    return updated;
  }

  private async generateUniqueFolio(estandarCodigo: string): Promise<string> {
    const prefix = (estandarCodigo || 'PROC').replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'PROC';
    for (let attempt = 0; attempt < 5; attempt++) {
      const random = crypto.randomBytes(4).toString('hex').toUpperCase();
      const year = new Date().getFullYear();
      const folio = `PROC-${prefix}-${year}-${random}`;
      const { data } = await this.supabase.admin
        .from('certification_processes').select('id').eq('folio', folio).maybeSingle();
      if (!data) return folio;
    }
    throw new ConflictException('No se pudo generar un folio único. Intenta de nuevo.');
  }

  // ════════════════════════════════════════════════════════════════════════
  //  ACCESO / PROPIEDAD — reutilizado por StagesService y EvidencesService
  // ════════════════════════════════════════════════════════════════════════

  async getProcessRaw(id: string) {
    const { data, error } = await this.supabase.admin
      .from('certification_processes').select('*').eq('id', id).single();
    if (error || !data) throw new NotFoundException('Proceso de certificación no encontrado.');
    return data;
  }

  /**
   * Verifica que `user` pueda actuar sobre el proceso `id` y devuelve el
   * proceso. Un EVALUADOR solo puede ver/actuar sobre SUS procesos
   * asignados; un CANDIDATO solo sobre el suyo; ADMIN/SUPER_ADMIN sin
   * restricción. Lanza ForbiddenException en cualquier otro caso — esta es
   * la barrera que bloquea "evaluador viendo proceso de otro" y "candidato
   * viendo expediente ajeno".
   */
  async getProcessForActor(id: string, user: JwtUser) {
    const process = await this.getProcessRaw(id);
    if (ADMIN_ROLES.includes(user.role)) return process;

    if (user.role === 'EVALUADOR') {
      if (process.evaluator_id !== user.id) {
        throw new ForbiddenException('No tienes acceso a este proceso: no eres el evaluador asignado.');
      }
      return process;
    }

    if (user.role === 'CANDIDATO') {
      const { data: participant } = await this.supabase.admin
        .from('participants').select('id, user_id').eq('id', process.participant_id).single();
      if (!participant || participant.user_id !== user.id) {
        throw new ForbiddenException('No tienes acceso a este expediente de certificación.');
      }
      // El candidato siempre puede abrir su expediente (Derechos y
      // obligaciones está siempre visible); cada etapa siguiente la libera
      // el evaluador (ver getActiveStages / assertStageUnlockedForCandidate).
      return process;
    }

    throw new ForbiddenException('No tienes acceso a este proceso.');
  }

  /**
   * El evaluador asignado (o un admin) habilita el acceso del candidato a
   * su propio expediente. Antes de esto, el candidato solo ve el grupo en
   * su lista pero no puede abrirlo.
   */
  async enableForCandidate(processId: string, user: JwtUser) {
    const process = await this.getProcessRaw(processId);
    const isAdmin = ADMIN_ROLES.includes(user.role);
    const isAssignedEvaluador = user.role === 'EVALUADOR' && process.evaluator_id === user.id;
    if (!isAdmin && !isAssignedEvaluador) {
      throw new ForbiddenException('Solo el evaluador asignado o un admin pueden habilitar el acceso del candidato.');
    }
    if (process.candidate_enabled) return process;

    const { data, error } = await this.supabase.admin
      .from('certification_processes')
      .update({ candidate_enabled: true })
      .eq('id', processId)
      .select('*')
      .single();
    if (error || !data) throw new ConflictException('No se pudo habilitar el acceso del candidato.');

    await this.auditLogs.log({
      user_id: user.id, action: 'CANDIDATO_HABILITADO', entity: ENTITY, entityid: processId,
    });
    return data;
  }

  /**
   * Elimina definitivamente un grupo ya cancelado — solo cuando TODOS sus
   * candidatos están en CANCELADO. Borra el historial de esos procesos y,
   * si el grupo tenía nombre, también la fila de `groups` (y sus sesiones).
   * Acción destructiva: solo un admin puede hacerla.
   */
  async deleteCancelledGroup(dto: DeleteGroupDto, user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Solo un admin puede eliminar un grupo.');
    }

    const { data: processes, error } = await this.supabase.admin
      .from('certification_processes').select('id, status').in('id', dto.process_ids);
    if (error) throw new ConflictException(error.message);
    if (!processes || processes.length !== dto.process_ids.length) {
      throw new NotFoundException('Alguno de los procesos indicados no existe.');
    }
    if (processes.some((p: { status: string }) => p.status !== 'CANCELADO')) {
      throw new ConflictException('Solo se puede eliminar un grupo cuando todos sus candidatos están cancelados.');
    }

    await this.supabase.admin.from('certification_processes').delete().in('id', dto.process_ids);
    if (dto.group_id) {
      await this.supabase.admin.from('sessions').delete().eq('group_id', dto.group_id);
      await this.supabase.admin.from('groups').delete().eq('id', dto.group_id);
    }

    await this.auditLogs.log({
      user_id: user.id, action: 'GRUPO_ELIMINADO', entity: ENTITY, entityid: dto.group_id ?? 'sin-grupo',
      metadata: { process_ids: dto.process_ids },
    });
    return { message: 'Grupo eliminado.' };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  CONSULTAR
  // ════════════════════════════════════════════════════════════════════════

  /**
   * Etapas ACTIVAS del proceso, en orden. `candidate_access` indica si el
   * candidato puede verla y actuar en ella: "Derechos y obligaciones" siempre;
   * las demás solo cuando el evaluador (o admin) le da permiso. Las etapas
   * desactivadas del catálogo (plan, instrumento, cédula, encuestas — ahora
   * fusionadas en otras) no se devuelven aunque el proceso las tenga.
   */
  async getActiveStages(processId: string) {
    const { data: stages } = await this.supabase.admin
      .from('certification_process_stages')
      .select('*, certification_stage_catalog ( name, description, stage_order, is_active )')
      .eq('process_id', processId);

    const ordered = (stages ?? [])
      .filter((s: any) => s.certification_stage_catalog?.is_active !== false)
      .sort((a: any, b: any) => (a.certification_stage_catalog?.stage_order ?? 0) - (b.certification_stage_catalog?.stage_order ?? 0));

    return ordered.map((s: any) => {
      const candidate_access = ALWAYS_VISIBLE_STAGES.includes(s.stage_code) || s.metadata?.candidate_enabled === true;
      return { ...s, candidate_access, locked: !candidate_access };
    });
  }

  /** El candidato solo puede ver/actuar sobre una etapa que su evaluador ya le habilitó. */
  async assertStageUnlockedForCandidate(processId: string, stageCode: string, user: JwtUser) {
    if (user.role !== 'CANDIDATO') return;
    const stages = await this.getActiveStages(processId);
    const stage = stages.find((s: any) => s.stage_code === stageCode);
    if (stage && !stage.candidate_access) {
      throw new ForbiddenException('Tu evaluador aún no te habilita esta etapa.');
    }
  }

  async getOne(id: string, user: JwtUser) {
    const process = await this.getProcessForActor(id, user);

    const [stages, { data: participant }, { data: estandar }, { data: course }, { data: group }, { data: evaluator }] = await Promise.all([
      this.getActiveStages(id),
      this.supabase.admin.from('participants').select('id, full_name, email, phone, user_id').eq('id', process.participant_id).single(),
      this.supabase.admin.from('estandares').select('*').eq('id', process.estandar_id).single(),
      this.supabase.admin.from('courses').select('id, name, code').eq('id', process.course_id).single(),
      process.group_id ? this.supabase.admin.from('groups').select('id, name').eq('id', process.group_id).single() : Promise.resolve({ data: null }),
      this.supabase.admin.from('users').select('id, full_name, email').eq('id', process.evaluator_id).single(),
    ]);

    const { data: judgment } = await this.supabase.admin
      .from('process_judgments').select('*').eq('process_id', id).maybeSingle();

    return { ...process, stages, participant, estandar, course, group, evaluator, judgment: judgment ?? null };
  }

  /**
   * Modo grupo: el estado del plan de cada expediente del evaluador, en una
   * sola consulta (para saber de quién copiar y a quién le falta).
   */
  async planesMios(user: JwtUser) {
    if (user.role !== 'EVALUADOR' && !ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Solo el evaluador o la administración.');
    }
    const { data: procesos, error } = await this.supabase.admin
      .from('certification_processes').select('id').eq('evaluator_id', user.id);
    if (error) throw new ConflictException(error.message);
    const ids = (procesos ?? []).map((p) => p.id);
    const planes: unknown[] = [];
    for (let i = 0; i < ids.length; i += 150) {
      const { data, error: e } = await this.supabase.admin.from('evaluation_plans')
        .select('process_id, status, planned_start, planned_end, location, modality, criteria->evaluacion')
        .in('process_id', ids.slice(i, i + 150));
      if (e) throw new ConflictException(e.message);
      planes.push(...(data ?? []));
    }
    return planes;
  }

  async listMine(user: JwtUser, status?: string) {
    if (user.role === 'CANDIDATO') {
      const participant = await this.participants.resolveOrCreateSelfParticipant(user);
      let q = this.supabase.admin
        .from('certification_processes')
        .select('*, estandares ( codigo, nombre ), courses ( name, code ), groups ( id, name ), users:evaluator_id ( id, full_name, email )')
        .eq('participant_id', participant.id)
        .order('created_at', { ascending: false });
      if (status) q = q.eq('status', status);
      const { data, error } = await q;
      if (error) throw new ConflictException(error.message);
      return data ?? [];
    }
    if (user.role === 'EVALUADOR') {
      let q = this.supabase.admin
        .from('certification_processes')
        .select('*, estandares ( codigo, nombre ), courses ( name, code ), groups ( id, name ), participants ( full_name, email )')
        .eq('evaluator_id', user.id)
        .order('created_at', { ascending: false });
      if (status) q = q.eq('status', status);
      const { data, error } = await q;
      if (error) throw new ConflictException(error.message);
      return data ?? [];
    }
    return this.listAll(user, status);
  }

  async listAll(user: JwtUser, status?: string) {
    requireAdmin(user);
    let q = this.supabase.admin
      .from('certification_processes')
      .select('*, estandares ( codigo, nombre ), courses ( name, code ), groups ( id, name ), participants ( full_name, email ), users:evaluator_id ( full_name, email )')
      .order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw new ConflictException(error.message);
    return data ?? [];
  }

  // ════════════════════════════════════════════════════════════════════════
  //  TRANSICIONES DE ESTADO DEL PROCESO — siempre con rastro en audit_logs
  // ════════════════════════════════════════════════════════════════════════

  async advanceStatus(processId: string, toStatus: string, user: JwtUser, extra: Record<string, unknown> = {}) {
    const process = await this.getProcessRaw(processId);
    if (process.status === toStatus) return process;
    if (!canTransition(process.status, toStatus)) {
      throw new ConflictException(`El proceso no puede pasar de ${process.status} a ${toStatus}.`);
    }
    const { data, error } = await this.supabase.admin
      .from('certification_processes')
      .update({ status: toStatus, ...extra })
      .eq('id', processId)
      .select('*')
      .single();
    if (error || !data) throw new ConflictException('No se pudo actualizar el estado del proceso.');
    await this.auditLogs.log({
      user_id: user.id,
      action: 'CERTIFICATION_PROCESS_STATUS_CHANGED',
      entity: ENTITY,
      entityid: processId,
      old_data: { status: process.status },
      metadata: { status: toStatus },
    });
    return data;
  }
}
