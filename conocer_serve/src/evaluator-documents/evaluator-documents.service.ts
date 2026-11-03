import { metadatosArchivo } from '../common/archivos/archivo.interceptor';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MULTI_FILE_TYPES, puedeVerDocumento } from './evaluator-documents.rules';
import { ReviewEvaluatorDocumentDto } from './dto/review-evaluator-document.dto';
import { ADMIN_ROLES } from '../common/roles';

type JwtUser = { id: string; role: string; email: string };
interface EvaluatorDocument {
  id: string; user_id: string; type: string; file_path: string; file_name: string; status: string;
}

const BUCKET = 'evaluator-documents';
const TABLE = 'evaluator_documents';
/** Enlaces más cortos que los de candidatos: aquí hay datos fiscales y bancarios. */
const SIGNED_URL_SECONDS = 60 * 5;

/** Expediente del evaluador. Lo ven solo su dueño y los administradores. */
@Injectable()
export class EvaluatorDocumentsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {}

  private requireAdmin(user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) throw new ForbiddenException('No tienes permisos para esta acción.');
  }

  private async getDocument(id: string): Promise<EvaluatorDocument> {
    const { data, error } = await this.supabase.admin.from(TABLE).select('*').eq('id', id).maybeSingle();
    if (error || !data) throw new NotFoundException('Documento no encontrado.');
    return data as EvaluatorDocument;
  }

  async listMine(user: JwtUser) {
    if (user.role !== 'EVALUADOR') throw new ForbiddenException('Esta acción es solo para evaluadores.');
    return this.listByUser(user.id);
  }

  async listFor(userId: string, user: JwtUser) {
    this.requireAdmin(user);
    return this.listByUser(userId);
  }

  private async listByUser(userId: string) {
    const { data, error } = await this.supabase.admin
      .from(TABLE).select('*').eq('user_id', userId).order('uploaded_at', { ascending: false });
    if (error) throw new ConflictException(error.message);
    return data ?? [];
  }

  async upload(file: Express.Multer.File | undefined, type: string, user: JwtUser) {
    if (user.role !== 'EVALUADOR') throw new ForbiddenException('Esta acción es solo para evaluadores.');
    if (!file) {
      throw new BadRequestException('Selecciona el archivo que vas a subir.');
    }

    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${user.id}/${Date.now()}-${safeName}`;
    const { error: uploadErr } = await this.supabase.admin.storage
      .from(BUCKET).upload(path, file.buffer, { contentType: file.mimetype, upsert: false });
    if (uploadErr) throw new ConflictException(`No se pudo subir el archivo: ${uploadErr.message}`);

    const { data, error } = await this.supabase.admin
      .from(TABLE)
      .insert({
        user_id: user.id, type, file_path: path, file_name: file.originalname,
        mime_type: file.mimetype, size_bytes: file.size, status: 'pending',
      })
      .select('*')
      .single();
    if (error) {
      await this.supabase.admin.storage.from(BUCKET).remove([path]);
      throw new ConflictException(error.message);
    }

    if (!MULTI_FILE_TYPES.includes(type)) await this.removePrevious(user.id, type, data.id);

    await this.auditLogs.log({
      user_id: user.id, action: 'EVALUATOR_DOCUMENT_UPLOADED', entity: TABLE, entityid: data.id, metadata: { type, ...metadatosArchivo(file) },
    });
    await this.notifications.notifyAdmins({
      type: 'DOCUMENT_UPLOADED',
      title: 'Documento de evaluador para validar',
      message: 'Un evaluador subió un documento a su expediente.',
      payload: { document_id: data.id, user_id: user.id, type },
    });
    return data;
  }

  /** Reemplazo: el archivo nuevo ya quedó guardado, así que el anterior se puede borrar. */
  private async removePrevious(userId: string, type: string, keepId: string) {
    const { data: previous } = await this.supabase.admin
      .from(TABLE).select('id, file_path').eq('user_id', userId).eq('type', type).neq('id', keepId);
    if (!previous?.length) return;
    await this.supabase.admin.storage.from(BUCKET).remove(previous.map((d: { file_path: string }) => d.file_path));
    await this.supabase.admin.from(TABLE).delete().in('id', previous.map((d: { id: string }) => d.id));
  }

  /** Cada apertura queda en auditoría. */
  async getSignedUrl(id: string, user: JwtUser) {
    const doc = await this.getDocument(id);
    if (!puedeVerDocumento(user, doc.user_id)) throw new ForbiddenException('No puedes ver este documento.');

    const { data, error } = await this.supabase.admin.storage.from(BUCKET).createSignedUrl(doc.file_path, SIGNED_URL_SECONDS);
    if (error || !data) throw new NotFoundException('No se pudo generar el enlace del archivo.');

    await this.auditLogs.log({
      user_id: user.id, action: 'EVALUATOR_DOCUMENT_VIEWED', entity: TABLE, entityid: id, metadata: { type: doc.type, owner_id: doc.user_id },
    });
    return { url: data.signedUrl };
  }

  async review(id: string, dto: ReviewEvaluatorDocumentDto, user: JwtUser) {
    this.requireAdmin(user);
    const motivo = dto.motivo?.trim();
    if (dto.status === 'rejected' && !motivo) throw new BadRequestException('Indica el motivo del rechazo.');
    await this.getDocument(id);

    const { data, error } = await this.supabase.admin
      .from(TABLE)
      .update({
        status: dto.status,
        motivo_rechazo: dto.status === 'rejected' ? motivo : null,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);

    await this.auditLogs.log({
      user_id: user.id, action: dto.status === 'validated' ? 'EVALUATOR_DOCUMENT_VALIDATED' : 'EVALUATOR_DOCUMENT_REJECTED',
      entity: TABLE, entityid: id,
    });
    if (dto.status === 'rejected') {
      await this.notifications.notifyUser(data.user_id, {
        type: 'DOCUMENTO', title: 'Documento por corregir', message: `Un documento de tu expediente fue rechazado: ${motivo}`,
        payload: { document_id: id },
      });
    }
    return data;
  }

  /** El evaluador borra lo suyo mientras no esté validado; el administrador, siempre. */
  async remove(id: string, user: JwtUser) {
    const doc = await this.getDocument(id);
    const isAdmin = ADMIN_ROLES.includes(user.role);
    if (!isAdmin && doc.user_id !== user.id) throw new ForbiddenException('No puedes eliminar este documento.');
    if (!isAdmin && doc.status === 'validated') throw new ConflictException('Un documento validado solo lo elimina un administrador.');

    await this.supabase.admin.storage.from(BUCKET).remove([doc.file_path]);
    const { error } = await this.supabase.admin.from(TABLE).delete().eq('id', id);
    if (error) throw new ConflictException(error.message);

    await this.auditLogs.log({
      user_id: user.id, action: 'EVALUATOR_DOCUMENT_DELETED', entity: TABLE, entityid: id, metadata: { type: doc.type, owner_id: doc.user_id },
    });
    return { message: 'Documento eliminado.' };
  }
}
