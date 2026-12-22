import { metadatosArchivo } from '../common/archivos/archivo.interceptor';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { ParticipantsService } from '../participants/participants.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ADMIN_ROLES, requireAdmin } from '../common/roles';
import { DOCUMENTOS_REQUERIDOS, documentosDeUsuario, documentosFaltantes } from './documentos-requeridos';

type JwtUser = { id: string; role: string; email: string };
type ParticipantRow = { id: string; user_id: string | null };

const BUCKET = 'documents';

@Injectable()
export class DocumentsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly participants: ParticipantsService,
    private readonly auditLogs: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {}


  /**
   * Administrador: cualquiera. Evaluador: solo candidatos que tiene asignados.
   */
  private async assertCanAccessParticipant(participantId: string | null | undefined, user: JwtUser) {
    if (ADMIN_ROLES.includes(user.role)) return;
    if (!participantId || user.role !== 'EVALUADOR') {
      throw new ForbiddenException('No tienes permisos para esta acción.');
    }
    const { data } = await this.supabase.admin
      .from('certification_processes').select('id')
      .eq('participant_id', participantId).eq('evaluator_id', user.id).neq('status', 'CANCELADO')
      .limit(1);
    if (!data?.length) throw new ForbiddenException('No tienes acceso a los documentos de este candidato.');
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  UPLOAD
  // ════════════════════════════════════════════════════════════════════════════

  /** El propio candidato (CANDIDATO) sube un documento suyo. */
  async uploadSelf(file: Express.Multer.File | undefined, type: string, user: JwtUser) {
    if (user.role !== 'CANDIDATO') {
      throw new ForbiddenException('Esta acción es solo para candidatos.');
    }
    const participant = await this.participants.resolveOrCreateSelfParticipant(user);
    return this.storeDocument(file, type, participant, user);
  }

  /** Un admin sube un documento en nombre de un candidato. */
  async uploadForParticipant(
    file: Express.Multer.File | undefined,
    dto: { type: string; participant_id: string },
    user: JwtUser,
  ) {
    requireAdmin(user);
    const { data: participant, error } = await this.supabase.admin
      .from('participants')
      .select('id, user_id')
      .eq('id', dto.participant_id)
      .single<ParticipantRow>();
    if (error || !participant) throw new NotFoundException('Participante no encontrado.');
    return this.storeDocument(file, dto.type, participant, user);
  }

  private async storeDocument(
    file: Express.Multer.File | undefined,
    type: string,
    participant: ParticipantRow,
    user: JwtUser,
  ) {
    if (!file) {
      throw new BadRequestException('Selecciona el archivo que vas a subir.');
    }
    // QA-0189: la fotografía va impresa en el certificado; un PDF no sirve.
    if (type === 'FOTOGRAFIA' && !file.mimetype?.startsWith('image/')) {
      throw new BadRequestException('La fotografía debe ser una imagen JPG, PNG o WEBP, no un PDF.');
    }

    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${participant.id}/${Date.now()}-${safeName}`;

    const { error: uploadErr } = await this.supabase.admin.storage
      .from(BUCKET)
      .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });
    if (uploadErr) {
      throw new ConflictException(
        `No se pudo subir el archivo: ${uploadErr.message}. Verifica que el bucket "${BUCKET}" exista en Supabase Storage.`,
      );
    }

    const { data, error } = await this.supabase.admin
      .from('documents')
      .insert({
        participant_id: participant.id,
        type,
        file_path: storagePath,
        file_name: file.originalname,
        mime_type: file.mimetype,
        size_bytes: file.size,
        status: 'pending',
      })
      .select('*')
      .single();

    if (error) {
      // Limpieza best-effort si falla el insert después de subir el archivo
      await this.supabase.admin.storage.from(BUCKET).remove([storagePath]);
      throw new ConflictException(error.message);
    }

    await this.auditLogs.log({
      user_id: user.id,
      action: 'DOCUMENT_UPLOADED',
      entity: 'documents',
      entityid: data.id,
      metadata: { type, participant_id: participant.id, ...metadatosArchivo(file) },
    });

    // Todo documento subido por (o para) un candidato queda "pending" hasta
    // que un admin confirme su veracidad — el aviso es lo que dispara esa
    // revisión humana (evitamos que quede subido en silencio, sin que
    // nadie lo note).
    const { data: participantRow } = await this.supabase.admin
      .from('participants')
      .select('full_name')
      .eq('id', participant.id)
      .single<{ full_name: string }>();
    await this.notifications.notifyAdmins({
      type: 'DOCUMENT_UPLOADED',
      title: 'Nuevo documento para validar',
      message: `${participantRow?.full_name ?? 'Un candidato'} subió ${this.typeLabel(type)}. Revisa su veracidad.`,
      payload: { document_id: data.id, participant_id: participant.id, user_id: participant.user_id, full_name: participantRow?.full_name, type },
    });

    return data;
  }

  private typeLabel(type: string): string {
    const labels: Record<string, string> = {
      INE: 'su identificación oficial (INE)',
      COMPROBANTE_DOMICILIO: 'su comprobante de domicilio',
      CURP: 'su CURP',
      COMPROBANTE_ESTUDIOS: 'su comprobante de estudios',
      FOTOGRAFIA: 'una fotografía',
      CURRICULUM: 'su currículum',
      OTRO: 'un documento',
    };
    return labels[type] ?? `un documento (${type})`;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  LIST / GET
  // ════════════════════════════════════════════════════════════════════════════

  /** Obligatorios que faltan: por subir (bloquea enviar la ficha) y por validar (bloquea entrar a un grupo). */
  async requeridos(userId: string) {
    const docs = await documentosDeUsuario(this.supabase.admin, userId);
    const falta_subir = documentosFaltantes(docs, 'subidos');
    // Por qué falta: si lo último que subió de ese tipo fue rechazado, el motivo del admin.
    let rechazados: { type: string; motivo: string | null }[] = [];
    if (falta_subir.length) {
      const { data: parts } = await this.supabase.admin.from('participants').select('id').eq('user_id', userId);
      const ids = (parts ?? []).map((p: { id: string }) => p.id);
      if (ids.length) {
        const { data } = await this.supabase.admin.from('documents')
          .select('type, status, observaciones, uploaded_at')
          .in('participant_id', ids).in('type', falta_subir)
          .order('uploaded_at', { ascending: false });
        const ultimo = new Map<string, { status: string; observaciones: string | null }>();
        for (const d of data ?? []) if (!ultimo.has(d.type)) ultimo.set(d.type, d);
        rechazados = [...ultimo].filter(([, d]) => d.status === 'rejected').map(([type, d]) => ({ type, motivo: d.observaciones }));
      }
    }
    return {
      requeridos: [...DOCUMENTOS_REQUERIDOS],
      falta_subir,
      falta_validar: documentosFaltantes(docs, 'validados'),
      rechazados,
    };
  }

  async list(user: JwtUser, participantId?: string) {
    let q = this.supabase.admin
      .from('documents')
      .select('*, participants ( id, full_name, email )')
      .order('uploaded_at', { ascending: false });

    if (user.role === 'CANDIDATO') {
      // Un candidato solo puede ver sus propios documentos, sin importar el query param.
      const own = await this.participants.resolveOrCreateSelfParticipant(user);
      q = q.eq('participant_id', own.id);
    } else {
      await this.assertCanAccessParticipant(participantId, user);
      if (participantId) q = q.eq('participant_id', participantId);
    }

    const { data, error } = await q;
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  async getSignedUrl(id: string, user: JwtUser) {
    const { data: doc, error } = await this.supabase.admin
      .from('documents')
      .select('id, file_path, participant_id')
      .eq('id', id)
      .single<{ id: string; file_path: string; participant_id: string | null }>();
    if (error || !doc) throw new NotFoundException('Documento no encontrado.');

    if (user.role === 'CANDIDATO') {
      const own = await this.participants.resolveOrCreateSelfParticipant(user);
      if (doc.participant_id !== own.id) {
        throw new ForbiddenException('No puedes ver este documento.');
      }
    } else {
      await this.assertCanAccessParticipant(doc.participant_id, user);
      if (user.role === 'EVALUADOR') {
        await this.auditLogs.log({
          user_id: user.id, action: 'DOCUMENT_VIEWED', entity: 'documents', entityid: id,
          metadata: { participant_id: doc.participant_id },
        });
      }
    }

    const { data, error: signErr } = await this.supabase.admin.storage
      .from(BUCKET)
      .createSignedUrl(doc.file_path, 60 * 10); // 10 minutos
    if (signErr || !data) throw new NotFoundException('No se pudo generar el enlace del archivo.');
    return { url: data.signedUrl };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  VALIDAR / RECHAZAR
  // ════════════════════════════════════════════════════════════════════════════

  async updateStatus(id: string, status: 'validated' | 'rejected', user: JwtUser, observaciones?: string) {
    requireAdmin(user);
    const motivo = observaciones?.trim();
    if (status === 'rejected' && !motivo) throw new BadRequestException('Indica qué debe corregir el candidato.');
    const { data, error } = await this.supabase.admin
      .from('documents')
      .update({ status, reviewed_by: user.id, observaciones: motivo || null })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw new NotFoundException('Documento no encontrado.');

    if (status === 'rejected' && data.participant_id) {
      const { data: participante } = await this.supabase.admin
        .from('participants').select('user_id').eq('id', data.participant_id).maybeSingle();
      if (participante?.user_id) {
        await this.notifications.notifyUser(participante.user_id, {
          type: 'DOCUMENTO', title: 'Documento por corregir', message: `${this.typeLabel(data.type)}: ${motivo}`,
          payload: { document_id: id },
        });
      }
    }

    await this.auditLogs.log({
      user_id: user.id,
      action: status === 'validated' ? 'DOCUMENT_VALIDATED' : 'DOCUMENT_REJECTED',
      entity: 'documents',
      entityid: id,
    });

    return data;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  DELETE
  // ════════════════════════════════════════════════════════════════════════════

  async remove(id: string, user: JwtUser) {
    requireAdmin(user);
    const { data: doc } = await this.supabase.admin
      .from('documents')
      .select('file_path')
      .eq('id', id)
      .single<{ file_path: string }>();
    if (!doc) throw new NotFoundException('Documento no encontrado.');

    await this.supabase.admin.storage.from(BUCKET).remove([doc.file_path]);
    const { error } = await this.supabase.admin.from('documents').delete().eq('id', id);
    if (error) throw new NotFoundException(error.message);

    await this.auditLogs.log({
      user_id: user.id,
      action: 'DOCUMENT_DELETED', entity: 'documents', entityid: id,
    });

    return { message: 'Documento eliminado.' };
  }
}
