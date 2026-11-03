import { metadatosArchivo } from '../common/archivos/archivo.interceptor';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { CertificationProcessService, JwtUser } from '../certification-process/certification-process.service';
import { StagesService } from '../certification-process/stages.service';
import { ADMIN_ROLES } from '../common/roles';

const BUCKET = 'evidences';

/**
 * `evidences` es la entidad principal para las evidencias del proceso (paso
 * "Recopilación de evidencias"). Solo guarda metadatos + ruta en la BD; el
 * archivo vive en el bucket privado de Storage. Un candidato nunca puede ver
 * evidencias de otro (se filtra siempre por el process_id, cuya propiedad ya
 * valida CertificationProcessService.getProcessForActor).
 */
/** diagnostico = foto del examen; producto = lista de cotejo; documento_firmado = formato en papel escaneado. */
const EVIDENCE_TYPES = ['diagnostico', 'producto', 'historica', 'foto_evaluacion', 'documento_firmado'];

@Injectable()
export class EvidencesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly processes: CertificationProcessService,
    private readonly stages: StagesService,
  ) {}

  async upload(
    processId: string,
    file: Express.Multer.File | undefined,
    dto: { evidence_type: string; description?: string; guia_id?: string },
    user: JwtUser,
  ) {
    if (!file) {
      throw new BadRequestException('Selecciona el archivo que vas a subir.');
    }
    const process = await this.processes.getOpenProcessForActor(processId, user);
    if (user.role === 'EVALUADOR' && process.evaluator_id !== user.id) {
      throw new ForbiddenException('No puedes subir evidencias a un proceso que no tienes asignado.');
    }
    if (!EVIDENCE_TYPES.includes(dto.evidence_type)) {
      throw new BadRequestException('Tipo de evidencia no válido.');
    }
    if (dto.evidence_type === 'documento_firmado' && user.role === 'CANDIDATO') {
      throw new ForbiddenException('El documento firmado en papel lo registra el evaluador.');
    }
    if (dto.guia_id) {
      const { data: guia } = await this.supabase.admin
        .from('guias_observacion').select('estandar_id').eq('id', dto.guia_id).maybeSingle();
      if (guia?.estandar_id !== process.estandar_id) {
        throw new BadRequestException('Ese producto no corresponde al estándar de este expediente.');
      }
    }
    // Un documento firmado se puede escanear después; lo evaluado, no.
    if (!['diagnostico', 'documento_firmado'].includes(dto.evidence_type) && !ADMIN_ROLES.includes(user.role)) {
      const { data: etapa } = await this.supabase.admin
        .from('certification_process_stages').select('status')
        .eq('process_id', processId).eq('stage_code', 'RECOPILACION_EVIDENCIAS').maybeSingle();
      if (etapa?.status === 'completed') {
        throw new ConflictException('La recopilación de evidencias ya se cerró.');
      }
    }
    if (user.role === 'CANDIDATO') {
      const { data: participant } = await this.supabase.admin
        .from('participants').select('user_id').eq('id', process.participant_id).single();
      if (!participant || participant.user_id !== user.id) {
        throw new ForbiddenException('No puedes subir evidencias al expediente de otro candidato.');
      }
      // El diagnóstico presencial (foto del examen) se sube en su etapa; los
      // productos solo cuando la recopilación de evidencias ya está desbloqueada.
      await this.processes.assertStageUnlockedForCandidate(
        processId, dto.evidence_type === 'diagnostico' ? 'DIAGNOSTICO' : 'RECOPILACION_EVIDENCIAS', user,
      );
    }

    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${processId}/${Date.now()}-${safeName}`;

    const { error: uploadErr } = await this.supabase.admin.storage
      .from(BUCKET)
      .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });
    if (uploadErr) {
      throw new ConflictException(
        `No se pudo subir el archivo: ${uploadErr.message}. Verifica que el bucket "${BUCKET}" exista en Supabase Storage.`,
      );
    }

    const { data, error } = await this.supabase.admin
      .from('evidences')
      .insert({
        process_id: processId,
        evidence_type: dto.evidence_type,
        description: dto.description ?? null,
        ...(dto.guia_id ? { guia_id: dto.guia_id } : {}),
        file_path: storagePath,
        file_name: file.originalname,
        mime_type: file.mimetype,
        size_bytes: file.size,
        captured_at: new Date().toISOString(),
        uploaded_by: user.id,
        status: 'pendiente',
      })
      .select('*')
      .single();

    if (error) {
      await this.supabase.admin.storage.from(BUCKET).remove([storagePath]);
      throw new ConflictException(error.message);
    }

    await this.stages.touchEvidenceStage(processId, user);

    await this.auditLogs.log({
      user_id: user.id,
      action: 'EVIDENCE_UPLOADED',
      entity: 'evidences',
      entityid: data.id,
      metadata: { process_id: processId, evidence_type: dto.evidence_type, ...metadatosArchivo(file) },
    });

    return data;
  }

  async list(processId: string, user: JwtUser) {
    await this.processes.getProcessForActor(processId, user);
    const { data, error } = await this.supabase.admin
      .from('evidences').select('*').eq('process_id', processId).order('created_at', { ascending: false });
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  async getSignedUrl(id: string, user: JwtUser) {
    const { data: evidence, error } = await this.supabase.admin
      .from('evidences').select('id, file_path, process_id').eq('id', id).single();
    if (error || !evidence) throw new NotFoundException('Evidencia no encontrada.');
    await this.processes.getProcessForActor(evidence.process_id, user);

    const { data, error: signErr } = await this.supabase.admin.storage
      .from(BUCKET).createSignedUrl(evidence.file_path, 60 * 10);
    if (signErr || !data) throw new NotFoundException('No se pudo generar el enlace del archivo.');
    return { url: data.signedUrl };
  }

  async review(id: string, dto: { status: 'validada' | 'rechazada' | 'requiere_correccion'; notes?: string }, user: JwtUser) {
    const { data: evidence, error } = await this.supabase.admin
      .from('evidences').select('*').eq('id', id).single();
    if (error || !evidence) throw new NotFoundException('Evidencia no encontrada.');

    const process = await this.processes.getOpenProcessForActor(evidence.process_id, user);
    if (!ADMIN_ROLES.includes(user.role) && !(user.role === 'EVALUADOR' && process.evaluator_id === user.id)) {
      throw new ForbiddenException('Solo el evaluador asignado o un administrador puede validar evidencias.');
    }
    if (!ADMIN_ROLES.includes(user.role) && evidence.evidence_type !== 'documento_firmado') {
      const { data: etapa } = await this.supabase.admin
        .from('certification_process_stages').select('status')
        .eq('process_id', evidence.process_id).eq('stage_code', 'RECOPILACION_EVIDENCIAS').maybeSingle();
      if (etapa?.status === 'completed') {
        throw new ConflictException('La recopilación de evidencias ya se cerró.');
      }
    }

    const { data: updated, error: updErr } = await this.supabase.admin
      .from('evidences')
      .update({ status: dto.status, notes: dto.notes ?? evidence.notes })
      .eq('id', id)
      .select('*')
      .single();
    if (updErr || !updated) throw new ConflictException('No se pudo actualizar la evidencia.');

    await this.auditLogs.log({
      user_id: user.id,
      action: 'EVIDENCE_REVIEWED',
      entity: 'evidences',
      entityid: id,
      old_data: { status: evidence.status },
      metadata: { status: dto.status, notes: dto.notes },
    });

    return updated;
  }

  /**
   * Elimina una evidencia (archivo + registro). El candidato solo puede
   * borrar lo que él subió, mientras no esté validado y la recopilación de
   * evidencias siga abierta — para corregir un archivo equivocado. Un admin
   * puede borrar cualquiera.
   */
  async remove(id: string, user: JwtUser) {
    const { data: evidence, error } = await this.supabase.admin
      .from('evidences').select('*').eq('id', id).single();
    if (error || !evidence) throw new NotFoundException('Evidencia no encontrada.');
    await this.processes.getProcessForActor(evidence.process_id, user);

    if (!ADMIN_ROLES.includes(user.role)) {
      if (evidence.uploaded_by !== user.id) {
        throw new ForbiddenException('Solo puedes eliminar los archivos que tú subiste.');
      }
      if (evidence.status === 'validada') {
        throw new ConflictException('Este archivo ya fue validado por tu evaluador; ya no se puede eliminar.');
      }
      const { data: stage } = await this.supabase.admin
        .from('certification_process_stages').select('status')
        .eq('process_id', evidence.process_id).eq('stage_code', 'RECOPILACION_EVIDENCIAS').maybeSingle();
      if (stage?.status === 'completed' && evidence.evidence_type !== 'diagnostico') {
        throw new ConflictException('La recopilación de evidencias ya se cerró; ya no se pueden eliminar archivos.');
      }
    }

    if (evidence.file_path) {
      await this.supabase.admin.storage.from(BUCKET).remove([evidence.file_path]);
    }
    const { error: delErr } = await this.supabase.admin.from('evidences').delete().eq('id', id);
    if (delErr) throw new ConflictException('No se pudo eliminar la evidencia.');

    await this.auditLogs.log({
      user_id: user.id,
      action: 'EVIDENCE_DELETED',
      entity: 'evidences',
      entityid: id,
      old_data: { file_name: evidence.file_name, status: evidence.status, guia_id: evidence.guia_id ?? null },
      metadata: { process_id: evidence.process_id },
    });
    return { message: 'Evidencia eliminada.' };
  }
}
