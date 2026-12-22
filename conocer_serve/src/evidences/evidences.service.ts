import { metadatosArchivo } from '../common/archivos/archivo.interceptor';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { CertificationProcessService, JwtUser } from '../certification-process/certification-process.service';
import { StagesService } from '../certification-process/stages.service';
import { ADMIN_ROLES } from '../common/roles';
import { NotificationsService } from '../notifications/notifications.service';
import { leerTodo } from '../common/leer-todo';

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
/** Expedientes que ya no se revisan. */
const CERRADOS = ['CANCELADO', 'CIERRE', 'AUN_NO_COMPETENTE'];
/** Estados que se pueden pedir en la bandeja. */
const ESTADOS_BANDEJA = ['pendiente', 'requiere_correccion', 'rechazada'];
/** Ids por consulta `in(...)`, para no pasarse del largo de URL. */
const LOTE_IDS = 150;

/** Las fotos de la evaluación solo las ven el evaluador del expediente y el Admin (ni el candidato ni el super admin). */
export function veFotosEvaluacion(user: JwtUser, process: { evaluator_id?: string | null }): boolean {
  return user.role === 'ADMIN' || (user.role === 'EVALUADOR' && process.evaluator_id === user.id);
}

export interface ItemBandeja {
  id: string;
  process_id: string;
  folio: string;
  candidato: string | null;
  correo: string | null;
  estandar: { codigo: string; nombre: string } | null;
  evidence_type: string;
  producto: string | null;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  description: string | null;
  status: string;
  notes: string | null;
  created_at: string;
  /** La recopilación ya se cerró: el evaluador ya no puede cambiarla (la administración sí). */
  bloqueada: boolean;
}

@Injectable()
export class EvidencesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly processes: CertificationProcessService,
    private readonly stages: StagesService,
    // Opcional para que el servicio también se construya sin ella (p. ej. en pruebas).
    @Optional() private readonly notifications?: NotificationsService,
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
    if (dto.evidence_type === 'foto_evaluacion' && user.role !== 'EVALUADOR') {
      throw new ForbiddenException('Las fotos de la evaluación las sube el evaluador del expediente.');
    }
    // La evidencia histórica también es del evaluador: el candidato no la sube.
    if (dto.evidence_type === 'historica' && user.role === 'CANDIDATO') {
      throw new ForbiddenException('La evidencia histórica la registra el evaluador.');
    }
    // En un grupo, las fotos de la evaluación se suben una vez para todo el grupo.
    if (dto.evidence_type === 'foto_evaluacion' && process.group_id) {
      throw new ConflictException('Este expediente es de un grupo: sube las fotos en "Evidencia de la evaluación" del grupo.');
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

    // El evaluador se entera sin abrir el expediente; varias subidas seguidas son un solo aviso.
    if (user.role === 'CANDIDATO' && process.evaluator_id) {
      const etapa = dto.evidence_type === 'diagnostico' ? 'DIAGNOSTICO' : 'RECOPILACION_EVIDENCIAS';
      await this.notifications?.notifyUserAgrupado(process.evaluator_id, `evidencias:${processId}:${etapa}`, (n) => ({
        type: 'PROCESO',
        title: n === 1 ? 'Evidencia nueva' : `${n} evidencias nuevas`,
        message: etapa === 'DIAGNOSTICO'
          ? `El candidato del expediente ${process.folio} subió la foto de su examen diagnóstico.`
          : `El candidato del expediente ${process.folio} subió ${n === 1 ? 'una evidencia' : `${n} evidencias`} por validar.`,
        payload: { process_id: processId, etapa },
      }));
    }

    return data;
  }

  async list(processId: string, user: JwtUser) {
    const process = await this.processes.getProcessForActor(processId, user);
    const { data, error } = await this.supabase.admin
      .from('evidences').select('*').eq('process_id', processId).order('created_at', { ascending: false });
    if (error) throw new NotFoundException(error.message);
    const fotos = veFotosEvaluacion(user, process);
    return (data ?? []).filter((e) => fotos || e.evidence_type !== 'foto_evaluacion');
  }

  async getSignedUrl(id: string, user: JwtUser) {
    const { data: evidence, error } = await this.supabase.admin
      .from('evidences').select('id, file_path, process_id, evidence_type').eq('id', id).single();
    if (error || !evidence) throw new NotFoundException('Evidencia no encontrada.');
    const process = await this.processes.getProcessForActor(evidence.process_id, user);
    if (evidence.evidence_type === 'foto_evaluacion' && !veFotosEvaluacion(user, process)) {
      throw new NotFoundException('Evidencia no encontrada.');
    }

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
    if (dto.status !== 'validada' && !dto.notes?.trim()) {
      throw new BadRequestException('Escribe el motivo: el candidato lo necesita para corregir su evidencia.');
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
      .update({ status: dto.status, notes: dto.notes?.trim() || evidence.notes })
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

    await this.avisarRevision(process, evidence, dto);
    return updated;
  }

  /**
   * El candidato se entera de la revisión sin tener que preguntar. Varias
   * revisiones seguidas del mismo expediente se juntan en un solo aviso.
   */
  private async avisarRevision(
    process: { id: string; folio: string; participant_id: string },
    evidence: { file_name: string; evidence_type: string; uploaded_by: string | null },
    dto: { status: string; notes?: string },
  ) {
    if (!this.notifications) return;
    const { data: participante } = await this.supabase.admin
      .from('participants').select('user_id').eq('id', process.participant_id).maybeSingle();
    const uid = participante?.user_id;
    // Solo si la subió el propio candidato (no los formatos que registra el evaluador).
    if (!uid || evidence.uploaded_by !== uid) return;
    const etapa = evidence.evidence_type === 'diagnostico' ? 'DIAGNOSTICO' : 'RECOPILACION_EVIDENCIAS';
    const nota = dto.notes?.trim();
    if (dto.status === 'validada') {
      await this.notifications.notifyUserAgrupado(uid, `validadas:${process.id}`, (n) => ({
        type: 'PROCESO',
        title: n === 1 ? 'Evidencia validada' : `${n} evidencias validadas`,
        message: n === 1 ? `Tu evaluador validó «${evidence.file_name}».` : `Tu evaluador validó ${n} de tus evidencias.`,
        payload: { process_id: process.id, etapa },
      }));
      return;
    }
    const corregir = dto.status === 'requiere_correccion';
    await this.notifications.notifyUserAgrupado(uid, `correccion:${process.id}`, (n) => ({
      type: 'PROCESO',
      title: n === 1 ? (corregir ? 'Evidencia por corregir' : 'Evidencia rechazada') : `${n} evidencias por atender`,
      message: n === 1
        ? `«${evidence.file_name}»${nota ? `: ${nota}` : ''}. Revísala en tu expediente.`
        : `Tu evaluador te dejó observaciones en ${n} evidencias. Revísalas en tu expediente.`,
      payload: { process_id: process.id, etapa },
    }));
  }

  /**
   * Bandeja de revisión: las evidencias de todos los expedientes abiertos del
   * evaluador (o de todos, para la administración) en el estado pedido, más
   * antiguas primero, para revisarlas sin abrir expediente por expediente.
   */
  async bandeja(user: JwtUser, estado = 'pendiente'): Promise<{ items: ItemBandeja[]; truncado: boolean }> {
    const esAdmin = ADMIN_ROLES.includes(user.role);
    if (!esAdmin && user.role !== 'EVALUADOR') {
      throw new ForbiddenException('La bandeja de evidencias es del evaluador o de la administración.');
    }
    if (!ESTADOS_BANDEJA.includes(estado)) throw new BadRequestException('Estado no válido.');

    const { filas: procesos, error: errP } = await leerTodo<any>(() => {
      let q = this.supabase.admin.from('certification_processes')
        .select('id, folio, status, participant_id, estandares ( codigo, nombre ), participants ( full_name, email )')
        .order('created_at', { ascending: true });
      if (!esAdmin) q = q.eq('evaluator_id', user.id);
      return q;
    });
    if (errP) throw new ConflictException(errP);
    const abiertos = procesos.filter((p) => !CERRADOS.includes(p.status));
    const porId = new Map(abiertos.map((p) => [p.id as string, p]));
    if (!abiertos.length) return { items: [], truncado: false };

    const ids = [...porId.keys()];
    const evidencias: any[] = [];
    const cerradas = new Set<string>();
    let truncado = false;
    for (let i = 0; i < ids.length; i += LOTE_IDS) {
      const lote = ids.slice(i, i + LOTE_IDS);
      const ev = await leerTodo<any>(() => this.supabase.admin.from('evidences')
        .select('id, process_id, evidence_type, description, file_name, mime_type, size_bytes, status, notes, created_at, uploaded_by, guia_id')
        .in('process_id', lote).eq('status', estado).order('created_at', { ascending: true }), 5000);
      if (ev.error) throw new ConflictException(ev.error);
      truncado ||= ev.truncado;
      evidencias.push(...ev.filas);
      const { data: etapas } = await this.supabase.admin.from('certification_process_stages')
        .select('process_id, status').in('process_id', lote).eq('stage_code', 'RECOPILACION_EVIDENCIAS');
      for (const e of etapas ?? []) if (e.status === 'completed') cerradas.add(e.process_id);
    }

    // Lo que subió el propio revisor (formatos firmados, fotos de la evaluación) no se revisa a sí mismo.
    const propias = evidencias.filter((e) => e.uploaded_by !== user.id
      && (e.evidence_type !== 'foto_evaluacion' || user.role !== 'SUPER_ADMIN'));
    const guiaIds = [...new Set(propias.map((e) => e.guia_id).filter(Boolean))] as string[];
    const productos = new Map<string, string>();
    for (let i = 0; i < guiaIds.length; i += LOTE_IDS) {
      const { data } = await this.supabase.admin.from('guias_observacion')
        .select('id, titulo, producto').in('id', guiaIds.slice(i, i + LOTE_IDS));
      for (const g of data ?? []) productos.set(g.id, g.producto || g.titulo);
    }

    const items = propias.map((e): ItemBandeja => {
      const p = porId.get(e.process_id);
      return {
        id: e.id,
        process_id: e.process_id,
        folio: p?.folio ?? '',
        candidato: p?.participants?.full_name ?? null,
        correo: p?.participants?.email ?? null,
        estandar: p?.estandares ?? null,
        evidence_type: e.evidence_type,
        producto: e.guia_id ? productos.get(e.guia_id) ?? null : null,
        file_name: e.file_name,
        mime_type: e.mime_type ?? null,
        size_bytes: e.size_bytes ?? null,
        description: e.description ?? null,
        status: e.status,
        notes: e.notes ?? null,
        created_at: e.created_at,
        bloqueada: !esAdmin && e.evidence_type !== 'documento_firmado' && cerradas.has(e.process_id),
      };
    });
    return { items, truncado };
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
