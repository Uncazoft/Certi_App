import {
  Optional,
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as QRCode from 'qrcode';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { CertificationProcessService, JwtUser } from '../certification-process/certification-process.service';
import { StagesService } from '../certification-process/stages.service';
import { CreateCertificateRequestDto } from './dto/create-certificate-request.dto';
import { ReviewCertificateRequestDto } from './dto/review-certificate-request.dto';
import { CorregirFolioDto, FOLIO_CONOCER, PreferenciasEntregaDto, UpdateTramiteDto } from './dto/update-tramite.dto';
import { isNextTramite } from '../certification-process/process-rules';
import { ADMIN_ROLES, requireAdmin } from '../common/roles';
import { CertificationsService } from '../certifications/certifications.service';


/**
 * Trámite del certificado. El certificado oficial lo emite CONOCER a través de
 * la ECE/OC: aquí solo se da seguimiento manual (sin plazos: puede tardar horas
 * o semanas). La fila de `certificates` es una constancia interna con QR que
 * nace cuando se registra la entrega. Solo se tramita un juicio 'competente'
 * ratificado por un administrador.
 */
@Injectable()
export class CertificatesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly config: ConfigService,
    private readonly processes: CertificationProcessService,
    private readonly stages: StagesService,
    @Optional() private readonly certifications?: CertificationsService,
  ) {}


  // ════════════════════════════════════════════════════════════════════════════
  //  TRÁMITE — certificate_requests
  // ════════════════════════════════════════════════════════════════════════════

  async createRequest(dto: CreateCertificateRequestDto, user: JwtUser) {
    requireAdmin(user);

    const process = await this.processes.getProcessRaw(dto.process_id);
    const { data: judgment } = await this.supabase.admin
      .from('process_judgments').select('result').eq('process_id', dto.process_id).maybeSingle();

    if (!judgment || judgment.result !== 'competente') {
      throw new ConflictException(
        'No se puede iniciar el trámite de certificado: el juicio del proceso debe ser "competente" (o aún no se ha emitido).',
      );
    }
    if (process.status === 'CANCELADO') {
      throw new ConflictException('Este proceso está cancelado.');
    }
    const { data: dictamen } = await this.supabase.admin
      .from('process_dictamenes').select('decision')
      .eq('process_id', dto.process_id).eq('vigente', true)
      .order('decided_at', { ascending: false }).limit(1).maybeSingle();
    if (dictamen?.decision !== 'ratificado') {
      throw new ConflictException('El juicio debe estar ratificado antes de iniciar el trámite.');
    }

    const { data: existing } = await this.supabase.admin
      .from('certificate_requests').select('id, status').eq('process_id', dto.process_id).maybeSingle();
    // Un trámite rechazado se retoma sobre la misma fila; las notas anteriores quedan en auditoría.
    if (existing && !['rechazada', 'cancelada'].includes(existing.status)) {
      throw new ConflictException(`Ya existe un trámite de certificado para este proceso (estado: ${existing.status}).`);
    }

    const { data, error } = existing
      ? await this.supabase.admin
          .from('certificate_requests')
          .update({ requested_by: user.id, status: 'pendiente', reviewed_by: null, reviewed_at: null })
          .eq('id', existing.id)
          .select('*')
          .single()
      : await this.supabase.admin
          .from('certificate_requests')
          .insert({ process_id: dto.process_id, requested_by: user.id, status: 'pendiente' })
          .select('*')
          .single();
    if (error) throw new ConflictException(error.message);

    // El candidato elige cómo recibir su certificado.
    await this.stages.enableStageForCandidate(dto.process_id, 'TRAMITE_CERTIFICADO');

    await this.stages.markStage(dto.process_id, 'TRAMITE_CERTIFICADO', 'in_progress', user, 'Trámite de certificado iniciado.');
    if (['DICTAMEN', 'RESULTADOS'].includes(process.status)) {
      await this.processes.advanceStatus(dto.process_id, 'TRAMITE', user);
    }

    await this.auditLogs.log({
      user_id: user.id, action: 'CERTIFICATE_REQUEST_CREATED', entity: 'certificate_requests', entityid: data.id,
      metadata: { process_id: dto.process_id },
    });

    return data;
  }

  async listRequests(user: JwtUser, processId?: string) {
    // Candidato y evaluador solo consultan el de su expediente.
    if (ADMIN_ROLES.includes(user.role) === false) {
      if (!processId) throw new ForbiddenException('No tienes permisos para esta acción.');
      await this.processes.getProcessForActor(processId, user);
    }
    let q = this.supabase.admin
      .from('certificate_requests')
      .select('*, certification_processes ( folio, participant_id, estandar_id ) ')
      .order('requested_at', { ascending: false });
    if (processId) q = q.eq('process_id', processId);
    const { data, error } = await q;
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  /** Aprobar el trámite significa enviarlo a la ECE/OC; el certificado lo emite CONOCER. */
  async reviewRequest(id: string, dto: ReviewCertificateRequestDto, user: JwtUser) {
    requireAdmin(user);

    const { data: request, error } = await this.supabase.admin
      .from('certificate_requests').select('*').eq('id', id).single();
    if (error || !request) throw new NotFoundException('Trámite de certificado no encontrado.');
    if (!['pendiente', 'en_revision'].includes(request.status)) {
      throw new ConflictException('Este trámite ya fue revisado.');
    }

    const now = new Date().toISOString();

    if (!dto.approve && !dto.notes?.trim()) {
      throw new ConflictException('Indica el motivo del rechazo.');
    }
    if (dto.approve && !request.modalidad_entrega) {
      throw new ConflictException('Elige y guarda la modalidad de entrega antes de enviar a la ECE/OC.');
    }
    if (!dto.approve) {
      const { data, error: updErr } = await this.supabase.admin
        .from('certificate_requests')
        .update({ status: 'rechazada', reviewed_by: user.id, reviewed_at: now, notes: dto.notes ?? null })
        .eq('id', id).select('*').single();
      if (updErr) throw new ConflictException(updErr.message);
      await this.auditLogs.log({
        user_id: user.id, action: 'CERTIFICATE_REQUEST_REJECTED', entity: 'certificate_requests', entityid: id,
        old_data: { status: request.status }, metadata: { status: 'rechazada', notes: dto.notes },
      });
      return data;
    }

    const { data: approvedRequest, error: approveErr } = await this.supabase.admin
      .from('certificate_requests')
      .update({ status: 'aprobada', tramite_estado: 'enviado_ece', reviewed_by: user.id, reviewed_at: now, notes: dto.notes ?? null })
      .eq('id', id).select('*').single();
    if (approveErr || !approvedRequest) throw new ConflictException('No se pudo aprobar el trámite.');

    await this.auditLogs.log({
      user_id: user.id, action: 'CERTIFICATE_REQUEST_APPROVED', entity: 'certificate_requests', entityid: id,
      old_data: { status: request.status }, metadata: { status: 'aprobada', tramite_estado: 'enviado_ece' },
    });

    return { request: approvedRequest, certificate: null };
  }

  /** El candidato elige modalidad de entrega y si su certificado lleva foto. */
  async setPreferences(id: string, dto: PreferenciasEntregaDto, user: JwtUser) {
    const request = await this.getRequest(id);
    const process = await this.processes.getProcessForActor(request.process_id, user);
    if (user.role === 'CANDIDATO') await this.processes.assertStageUnlockedForCandidate(process.id, 'TRAMITE_CERTIFICADO', user);
    else requireAdmin(user);
    if (request.tramite_estado === 'entregado') throw new ConflictException('El certificado ya fue entregado.');
    const { data, error } = await this.supabase.admin
      .from('certificate_requests')
      .update({ modalidad_entrega: dto.modalidad_entrega, con_foto: dto.con_foto })
      .eq('id', id).select('*').single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  /** El administrador registra cada paso del certificado oficial. */
  async updateTramite(id: string, dto: UpdateTramiteDto, user: JwtUser) {
    requireAdmin(user);
    const request = await this.getRequest(id);
    if (request.status !== 'aprobada') throw new ConflictException('Primero aprueba el trámite.');
    if (!isNextTramite(request.tramite_estado, dto.estado)) {
      throw new ConflictException(`El trámite no puede pasar de "${request.tramite_estado}" a "${dto.estado}".`);
    }
    const folioOficial = dto.folio_oficial?.trim() ? await this.validarFolio(dto.folio_oficial, id) : request.folio_oficial;
    if (dto.estado === 'expedido' && !folioOficial) {
      throw new ConflictException('Captura el folio del certificado emitido por CONOCER.');
    }
    // QA-0087: no se registran pasos con fecha futura.
    const hoy = new Date().toISOString().slice(0, 10);
    for (const f of [dto.fecha_expedicion, dto.fecha_entrega]) {
      if (f && f.slice(0, 10) > hoy) throw new ConflictException('La fecha no puede ser futura.');
    }

    // Primero la constancia: si falla, el trámite sigue en su paso y se puede reintentar.
    const certificate = dto.estado === 'entregado' ? await this.issueInternalRecord(request, user) : null;

    const { data, error } = await this.supabase.admin
      .from('certificate_requests')
      .update({
        tramite_estado: dto.estado,
        folio_oficial: folioOficial ?? null,
        fecha_expedicion: dto.fecha_expedicion ?? request.fecha_expedicion ?? null,
        fecha_entrega: dto.fecha_entrega ?? request.fecha_entrega ?? null,
      })
      .eq('id', id).select('*').single();
    if (error) throw new ConflictException(error.message);

    await this.auditLogs.log({
      user_id: user.id, action: 'CERTIFICATE_TRAMITE_UPDATED', entity: 'certificate_requests', entityid: id,
      old_data: { tramite_estado: request.tramite_estado }, metadata: { tramite_estado: dto.estado, folio_oficial: folioOficial ?? null },
    });

    if (dto.estado === 'entregado') {
      await this.stages.enableStageForCandidate(request.process_id, 'ENCUESTA_PROCESO_CERTIFICACION');
    }
    return { request: data, certificate };
  }

  /** QA-0145: corrige un folio CONOCER mal capturado; queda en bitácora con el motivo. */
  async corregirFolio(id: string, dto: CorregirFolioDto, user: JwtUser) {
    requireAdmin(user);
    const request = await this.getRequest(id);
    if (!request.folio_oficial) throw new ConflictException('Este trámite todavía no tiene folio CONOCER.');
    const folio = await this.validarFolio(dto.folio_oficial, id);
    if (folio === request.folio_oficial) throw new ConflictException('El folio nuevo es igual al actual.');
    const { data, error } = await this.supabase.admin
      .from('certificate_requests').update({ folio_oficial: folio }).eq('id', id).select('*').single();
    if (error) throw new ConflictException(error.message);
    await this.auditLogs.log({
      user_id: user.id, action: 'CERTIFICATE_FOLIO_CORRECTED', entity: 'certificate_requests', entityid: id,
      old_data: { folio_oficial: request.folio_oficial }, metadata: { folio_oficial: folio, motivo: dto.motivo.trim() },
    });
    return data;
  }

  /** QA-0145/QA-0085: formato válido y un folio por certificado. Devuelve el folio normalizado. */
  private async validarFolio(valor: string, id: string): Promise<string> {
    const folio = valor.trim().toUpperCase();
    if (!FOLIO_CONOCER.test(folio)) {
      throw new ConflictException('El folio CONOCER no es válido: usa de 6 a 40 letras, números, guiones o diagonales, con al menos 4 dígitos.');
    }
    const { data: repetido } = await this.supabase.admin.from('certificate_requests')
      .select('id').eq('folio_oficial', folio).neq('id', id).limit(1);
    if (repetido?.length) throw new ConflictException(`El folio ${folio} ya está registrado en otro certificado. Revisa el folio.`);
    return folio;
  }

  private async getRequest(id: string) {
    const { data, error } = await this.supabase.admin
      .from('certificate_requests').select('*').eq('id', id).single();
    if (error || !data) throw new NotFoundException('Trámite de certificado no encontrado.');
    return data;
  }

  /** Constancia interna verificable con QR. No sustituye al certificado de CONOCER. */
  private async issueInternalRecord(request: { id: string; process_id: string }, user: JwtUser) {
    const process = await this.processes.getProcessRaw(request.process_id);

    const { data: previo } = await this.supabase.admin
      .from('certificates').select('*').eq('certificate_request_id', request.id).maybeSingle();
    if (previo) return previo;

    const { data: estandar } = await this.supabase.admin
      .from('estandares').select('codigo').eq('id', process.estandar_id).single();

    const folio = await this.generateUniqueFolio(estandar?.codigo ?? 'CERT');
    const verificationToken = crypto.randomBytes(24).toString('hex');
    const frontendUrl = this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:4200';
    const verificationUrl = `${frontendUrl}/verificar/${verificationToken}`;
    const qrDataUrl = await QRCode.toDataURL(verificationUrl, { margin: 1, width: 320 });

    const { data: cedula } = await this.supabase.admin
      .from('evaluation_cedulas').select('total_score').eq('process_id', process.id).maybeSingle();

    // El trigger trg_validate_certificate_issuance exige que el proceso ya esté en EMISION.
    // El expediente cierra al responder la encuesta 2 (o lo cierra el administrador).
    await this.processes.advanceStatus(process.id, 'EMISION', user);

    const { data: certificate, error } = await this.supabase.admin
      .from('certificates')
      .insert({
        process_id: process.id,
        certificate_request_id: request.id,
        participant_id: process.participant_id,
        course_id: process.course_id,
        folio,
        verification_token: verificationToken,
        qr_data_url: qrDataUrl,
        final_grade: cedula?.total_score ?? null,
        status: 'vigente',
        issued_at: new Date().toISOString(),
        issued_by: user.id,
      })
      .select('*')
      .single();
    if (error) {
      // Sin constancia no hay entrega: el expediente vuelve a su estado y se puede reintentar.
      await this.supabase.admin.from('certification_processes').update({ status: process.status }).eq('id', process.id);
      throw new ConflictException(error.message);
    }

    await this.stages.markStage(process.id, 'TRAMITE_CERTIFICADO', 'completed', user, 'Certificado entregado.');

    // Si quien se certificó es evaluador, ya puede evaluar este estándar.
    const { data: participante } = await this.supabase.admin
      .from('participants').select('user_id').eq('id', process.participant_id).maybeSingle();
    if (participante?.user_id && process.estandar_id) {
      await this.certifications?.acreditarPorCertificado(participante.user_id, process.estandar_id, certificate).catch(() => false);
    }

    await this.auditLogs.log({
      user_id: user.id, action: 'CERTIFICATE_ISSUED', entity: 'certificates', entityid: certificate.id,
      metadata: { folio, process_id: process.id },
    });

    return certificate;
  }

  private async generateUniqueFolio(estandarCodigo: string): Promise<string> {
    const prefix = (estandarCodigo || 'CERT').replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'CERT';
    for (let attempt = 0; attempt < 5; attempt++) {
      const random = crypto.randomBytes(4).toString('hex').toUpperCase();
      const year = new Date().getFullYear();
      const folio = `${prefix}-${year}-${random}`;
      const { data } = await this.supabase.admin
        .from('certificates').select('id').eq('folio', folio).maybeSingle();
      if (!data) return folio;
    }
    throw new ConflictException('No se pudo generar un folio único. Intenta de nuevo.');
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  LISTAR
  // ════════════════════════════════════════════════════════════════════════════

  async list(user: JwtUser, filters: { participant_id?: string; course_id?: string } = {}) {
    requireAdmin(user);
    let q = this.supabase.admin
      .from('certificates')
      .select(`*, participants ( id, full_name, email ), courses ( id, name, code )`)
      .order('issued_at', { ascending: false });
    if (filters.participant_id) q = q.eq('participant_id', filters.participant_id);
    if (filters.course_id) q = q.eq('course_id', filters.course_id);
    const { data, error } = await q;
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  async listMine(user: JwtUser) {
    if (user.role !== 'CANDIDATO') {
      throw new ForbiddenException('Esta acción es solo para candidatos.');
    }
    const { data: participant } = await this.supabase.admin
      .from('participants').select('id').eq('user_id', user.id).maybeSingle();
    if (!participant) return [];
    const { data, error } = await this.supabase.admin
      .from('certificates')
      .select(`*, courses ( id, name, code )`)
      .eq('participant_id', participant.id)
      .order('issued_at', { ascending: false });
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  REVOCAR
  // ════════════════════════════════════════════════════════════════════════════

  async revoke(id: string, reason: string | undefined, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('certificates')
      .update({ status: 'revocado', revocation_reason: reason ?? null, revoked_by: user.id })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw new NotFoundException('Certificado no encontrado.');

    await this.auditLogs.log({
      user_id: user.id, action: 'CERTIFICATE_REVOKED', entity: 'certificates', entityid: id, metadata: { reason },
    });

    return data;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  VERIFICACIÓN PÚBLICA (sin autenticación) — folio o token
  // ════════════════════════════════════════════════════════════════════════════

  /** Datos del PDF de un certificado vigente, por folio o código de verificación (lo mismo que muestra /verificar). */
  async datosPdf(ref: string) {
    const cleanRef = (ref ?? '').trim().replace(/[^a-zA-Z0-9-]/g, '').slice(0, 128);
    if (!cleanRef) throw new NotFoundException('Certificado no encontrado.');
    const { data } = await this.supabase.admin
      .from('certificates')
      .select('folio, status, issued_at, expires_at, qr_data_url, verification_token, certificate_request_id, participants ( full_name ), courses ( name, code )')
      .or(`folio.eq.${cleanRef},verification_token.eq.${cleanRef}`)
      .maybeSingle<Record<string, any>>();
    const vencido = data?.expires_at ? new Date(data.expires_at) < new Date() : false;
    if (!data || data.status !== 'vigente' || vencido) throw new NotFoundException('Este certificado no está vigente.');
    const { data: tramite } = data.certificate_request_id
      ? await this.supabase.admin.from('certificate_requests').select('folio_oficial').eq('id', data.certificate_request_id).maybeSingle()
      : { data: null };
    const frontendUrl = (this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:4200').split(',')[0].trim();
    return {
      nombre: data.participants?.full_name ?? '',
      estandarCodigo: data.courses?.code ?? '',
      estandarNombre: data.courses?.name ?? '',
      folio: data.folio,
      folioConocer: tramite?.folio_oficial ?? null,
      emitido: data.issued_at,
      vigencia: data.expires_at,
      qr: data.qr_data_url,
      url: `${frontendUrl}/verificar/${data.verification_token}`,
    };
  }

  async verifyPublic(ref: string) {
    const cleanRef = (ref ?? '').trim().replace(/[^a-zA-Z0-9-]/g, '').slice(0, 128);

    let found = false;
    let result: Record<string, unknown> | null = null;

    if (cleanRef) {
      const { data } = await this.supabase.admin
        .from('certificates')
        .select(`
          folio, status, issued_at, expires_at, final_grade, certificate_request_id,
          participants ( full_name ),
          courses ( name, code )
        `)
        .or(`folio.eq.${cleanRef},verification_token.eq.${cleanRef}`)
        .maybeSingle<{
          folio: string; status: string; issued_at: string; expires_at: string | null;
          final_grade: number | null;
          certificate_request_id: string | null;
          participants: { full_name: string } | null;
          courses: { name: string; code: string } | null;
        }>();

      if (data) {
        found = true;
        const { data: tramite } = data.certificate_request_id
          ? await this.supabase.admin.from('certificate_requests')
              .select('folio_oficial, fecha_expedicion').eq('id', data.certificate_request_id).maybeSingle()
          : { data: null };
        const expired = data.expires_at ? new Date(data.expires_at) < new Date() : false;
        result = {
          valid: data.status === 'vigente' && !expired,
          folio: data.folio,
          status: data.status === 'revocado' ? 'revocado' : expired ? 'vencido' : data.status,
          participant_name: data.participants?.full_name ?? null,
          course_name: data.courses?.name ?? null,
          course_code: data.courses?.code ?? null,
          issued_at: data.issued_at,
          expires_at: data.expires_at,
          final_grade: data.final_grade,
          folio_oficial: tramite?.folio_oficial ?? null,
          fecha_expedicion: tramite?.fecha_expedicion ?? null,
        };
      }
    }

    // No es un certificado: puede ser una constancia de participación de capacitación.
    if (!found && cleanRef) {
      const { data: c } = await this.supabase.admin
        .from('constancias')
        .select('folio, emitida_at, revocada_at, enrollments ( participants ( full_name ), groups ( name, courses ( name, code, modalidad_curso ) ) )')
        .or(`folio.eq.${cleanRef},verification_token.eq.${cleanRef}`)
        .maybeSingle<Record<string, any>>();
      if (c) {
        found = true;
        const curso = c.enrollments?.groups?.courses;
        result = {
          tipo: 'constancia',
          valid: !c.revocada_at,
          folio: c.folio,
          status: c.revocada_at ? 'revocado' : 'vigente',
          participant_name: c.enrollments?.participants?.full_name ?? null,
          course_name: curso?.name ?? null,
          course_code: curso?.code ?? null,
          modalidad: curso?.modalidad_curso ?? null,
          issued_at: c.emitida_at,
          aviso: 'Constancia de participación en una capacitación. No es un certificado de competencia CONOCER.',
        };
      }
    }

    await this.logValidation(cleanRef || (ref ?? '').trim().slice(0, 128), found);

    return result ?? { valid: false };
  }

  private async logValidation(referencia: string, exitoso: boolean) {
    try {
      // La tabla real (validation_logs) usa process_id/validation_type/status/
      // message/details — no `referencia`/`exitoso`. Se registra igual como
      // un evento de validación genérico para no perder la traza pública.
      await this.supabase.admin.from('validation_logs').insert({
        validation_type: 'PUBLIC_CERTIFICATE_LOOKUP',
        status: exitoso ? 'ok' : 'warning',
        message: exitoso ? 'Referencia encontrada.' : 'Referencia no encontrada.',
        details: { referencia },
      });
    } catch (err) {
      console.error('[CertificatesService] Error al registrar validation_logs:', err);
    }
  }

  async listValidationLogs(user: JwtUser, limit = 100) {
    if (user.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Solo el Super Admin puede ver este historial.');
    }
    const { data, error } = await this.supabase.admin
      .from('validation_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }
}
