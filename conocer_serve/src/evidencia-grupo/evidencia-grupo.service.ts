import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { JwtUser } from '../certification-process/certification-process.service';
import { metadatosArchivo, ArchivoValidado } from '../common/archivos/archivo.interceptor';
import { fechaTomaJpeg } from './exif';
import { TipoEvidenciaGrupo } from './dto/evidencia-grupo.dto';

const BUCKET = 'evidences';
/** El evaluador puede borrar lo que subió durante este tiempo; después, solo la administración. */
export const HORAS_PARA_BORRAR = 24;

interface Grupo { id: string; name: string | null; evaluator_id: string | null }
interface Fila {
  id: string; group_id: string; tipo: string; descripcion: string | null; file_path: string; file_name: string;
  mime_type: string | null; size_bytes: number | null; sha256: string | null; tomada_at: string | null;
  subido_at: string; subido_por: string | null;
}

/**
 * Evidencia de la evaluación por grupo: prueba de que la evaluación se llevó
 * a cabo y de que el evaluador estuvo ahí. La sube solo el evaluador del
 * grupo; la ven él y el Admin. Ni los candidatos ni el super admin.
 */
@Injectable()
export class EvidenciaGrupoService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  /** Lista del grupo, la más reciente primero, con liga temporal para verla. */
  async listar(groupId: string, user: JwtUser) {
    const grupo = await this.grupoVisible(groupId, user);
    const { data, error } = await this.supabase.admin.from('group_evidences')
      .select('*').eq('group_id', groupId).order('subido_at', { ascending: false });
    if (error) throw new ConflictException(error.message);
    const filas = (data ?? []) as Fila[];
    const ids = [...new Set(filas.map((f) => f.subido_por).filter((x): x is string => !!x))];
    const { data: usuarios } = ids.length
      ? await this.supabase.admin.from('users').select('id, full_name').in('id', ids)
      : { data: [] as { id: string; full_name: string | null }[] };
    const nombre = new Map((usuarios ?? []).map((u) => [u.id, u.full_name]));
    const ahora = Date.now();
    return {
      grupo: { id: grupo.id, nombre: grupo.name },
      horas_para_borrar: HORAS_PARA_BORRAR,
      evidencias: await Promise.all(filas.map(async (f) => {
        const { data: url } = await this.supabase.admin.storage.from(BUCKET).createSignedUrl(f.file_path, 60 * 30);
        return {
          id: f.id, tipo: f.tipo, descripcion: f.descripcion, file_name: f.file_name, mime_type: f.mime_type,
          size_bytes: f.size_bytes, tomada_at: f.tomada_at, subido_at: f.subido_at,
          subido_por: f.subido_por ? (nombre.get(f.subido_por) ?? null) : null,
          url: url?.signedUrl ?? null,
          puede_borrar: this.puedeBorrar(f, user, ahora),
        };
      })),
    };
  }

  async subir(groupId: string, file: Express.Multer.File | undefined, dto: { tipo?: TipoEvidenciaGrupo; descripcion?: string }, user: JwtUser) {
    if (!file) throw new BadRequestException('Selecciona la foto o el archivo que vas a subir.');
    const grupo = await this.leerGrupo(groupId);
    if (user.role !== 'EVALUADOR' || grupo.evaluator_id !== user.id) {
      throw new ForbiddenException('La evidencia de la evaluación la sube solo el evaluador del grupo.');
    }

    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const ruta = `grupos/${groupId}/${Date.now()}-${safeName}`;
    const { error: e1 } = await this.supabase.admin.storage.from(BUCKET)
      .upload(ruta, file.buffer, { contentType: file.mimetype, upsert: false });
    if (e1) throw new ConflictException(`No se pudo subir el archivo: ${e1.message}`);

    const { data, error } = await this.supabase.admin.from('group_evidences').insert({
      group_id: groupId,
      tipo: dto.tipo ?? 'foto_evaluacion',
      descripcion: dto.descripcion?.trim() || null,
      file_path: ruta,
      file_name: file.originalname,
      mime_type: file.mimetype,
      size_bytes: file.size,
      sha256: (file as Partial<ArchivoValidado>).sha256 ?? null,
      tomada_at: file.mimetype === 'image/jpeg' ? fechaTomaJpeg(file.buffer) : null,
      // subido_at lo pone la base de datos: es la hora del servidor.
      subido_por: user.id,
    }).select('*').single();
    if (error || !data) {
      await this.supabase.admin.storage.from(BUCKET).remove([ruta]);
      throw new ConflictException(error?.message ?? 'No se pudo guardar la evidencia.');
    }

    await this.auditLogs.log({
      user_id: user.id, action: 'GROUP_EVIDENCE_UPLOADED', entity: 'group_evidences', entityid: data.id,
      metadata: { group_id: groupId, tipo: data.tipo, tomada_at: data.tomada_at, ...metadatosArchivo(file) },
    });
    return data;
  }

  /**
   * El evaluador borra lo suyo dentro de las primeras 24 horas; después solo
   * el Admin, con motivo, y queda en la auditoría.
   */
  async eliminar(groupId: string, id: string, motivo: string | undefined, user: JwtUser) {
    await this.grupoVisible(groupId, user);
    const { data: f } = await this.supabase.admin.from('group_evidences')
      .select('*').eq('id', id).eq('group_id', groupId).maybeSingle<Fila>();
    if (!f) throw new NotFoundException('Evidencia no encontrada.');

    if (user.role === 'ADMIN') {
      if (!motivo?.trim() || motivo.trim().length < 5) throw new BadRequestException('Escribe el motivo para eliminar la evidencia.');
    } else if (!this.puedeBorrar(f, user, Date.now())) {
      throw new ForbiddenException(
        `Ya pasaron ${HORAS_PARA_BORRAR} horas desde que se subió: solo la administración puede eliminarla.`,
      );
    }

    const { error } = await this.supabase.admin.from('group_evidences').delete().eq('id', id);
    if (error) throw new ConflictException(error.message);
    await this.supabase.admin.storage.from(BUCKET).remove([f.file_path]);
    await this.auditLogs.log({
      user_id: user.id, action: 'GROUP_EVIDENCE_DELETED', entity: 'group_evidences', entityid: id,
      metadata: {
        group_id: groupId, motivo: motivo?.trim() || null, tipo: f.tipo, file_name: f.file_name, sha256: f.sha256,
        tomada_at: f.tomada_at, subido_at: f.subido_at, subido_por: f.subido_por,
      },
    });
    return { message: 'Evidencia eliminada.' };
  }

  // ── Ayudantes ───────────────────────────────────────────────────────────
  private puedeBorrar(f: Fila, user: JwtUser, ahora: number) {
    if (user.role === 'ADMIN') return true;
    return user.role === 'EVALUADOR' && f.subido_por === user.id
      && ahora - Date.parse(f.subido_at) < HORAS_PARA_BORRAR * 3_600_000;
  }

  private async leerGrupo(groupId: string): Promise<Grupo> {
    const { data } = await this.supabase.admin.from('groups').select('id, name, evaluator_id').eq('id', groupId).maybeSingle<Grupo>();
    if (!data) throw new NotFoundException('Grupo no encontrado.');
    return data;
  }

  /** La ven el evaluador del grupo y el Admin. */
  private async grupoVisible(groupId: string, user: JwtUser) {
    const grupo = await this.leerGrupo(groupId);
    if (user.role === 'ADMIN' || (user.role === 'EVALUADOR' && grupo.evaluator_id === user.id)) return grupo;
    throw new NotFoundException('Grupo no encontrado.');
  }
}
