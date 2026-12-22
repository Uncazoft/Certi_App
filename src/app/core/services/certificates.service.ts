import { environment } from '../../../environments/environment';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { apiErrorMessage } from '../utils/api-error';

export interface Certificate {
  id: string;
  process_id: string;
  certificate_request_id: string;
  participant_id: string;
  course_id: string;
  enrollment_id: string | null;
  folio: string;
  verification_token: string;
  qr_data_url: string;
  final_grade: number | null;
  attendance_percentage: number | null;
  status: 'vigente' | 'vencido' | 'revocado' | 'cancelado';
  issued_at: string;
  expires_at: string | null;
  issued_by: string;
  revocation_reason: string | null;
  revoked_by: string | null;
  participants?: { id: string; full_name: string; email: string } | null;
  courses?: { id: string; name: string; code: string } | null;
}

export interface CertificateVerification {
  valid: boolean;
  /** La consulta falló (sin conexión, demasiadas consultas, servicio apagado): NO significa que el certificado no exista. */
  error?: string;
  folio?: string;
  status?: 'vigente' | 'vencido' | 'revocado';
  participant_name?: string | null;
  course_name?: string | null;
  course_code?: string | null;
  issued_at?: string;
  expires_at?: string | null;
  final_grade?: number | null;
  attendance_percentage?: number | null;
  folio_oficial?: string | null;
  fecha_expedicion?: string | null;
  /** 'constancia': constancia de participación de capacitación (no es un certificado CONOCER). */
  tipo?: 'constancia';
  modalidad?: 'presencial' | 'en_linea' | null;
  aviso?: string;
}

export type TramiteEstado = 'pendiente' | 'enviado_ece' | 'solicitado_conocer' | 'expedido' | 'entregado';

export interface CertificateRequest {
  id: string;
  process_id: string;
  requested_by: string;
  status: 'pendiente' | 'en_revision' | 'aprobada' | 'rechazada' | 'cancelada';
  requested_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  notes: string | null;
  tramite_estado?: TramiteEstado;
  folio_oficial?: string | null;
  fecha_expedicion?: string | null;
  fecha_entrega?: string | null;
  modalidad_entrega?: 'fisica' | 'digital' | 'fisica_digital' | null;
  con_foto?: boolean | null;
}

export interface ValidationLogEntry {
  id: number;
  validation_type: string;
  status: 'ok' | 'warning' | 'error';
  message: string;
  details: Record<string, unknown>;
  created_at: string;
}

@Injectable({ providedIn: 'root' })
export class CertificatesService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private token() { return this.auth.getToken() ?? ''; }

  /** Inicia el trámite de certificado para un proceso (requiere dictamen 'competente'). */
  async createRequest(processId: string): Promise<{ ok: boolean; data: CertificateRequest | null; error?: string }> {
    try {
      const data = await firstValueFrom(
        this.api.post<CertificateRequest>('/certificate-requests', { process_id: processId }, this.token())
      );
      return { ok: true, data };
    } catch (err: unknown) {
      return { ok: false, data: null, error: this.extractError(err) };
    }
  }

  async listRequests(processId?: string): Promise<CertificateRequest[]> {
    const qs = processId ? `?process_id=${processId}` : '';
    try { return await firstValueFrom(this.api.get<CertificateRequest[]>(`/certificate-requests${qs}`, this.token())); }
    catch { return []; }
  }

  /** El candidato elige cómo recibe su certificado. */
  async setPreferences(id: string, modalidad_entrega: string, con_foto: boolean): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.patch(`/certificate-requests/${id}/preferencias`, { modalidad_entrega, con_foto }, this.token()));
      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, error: this.extractError(err) };
    }
  }

  /** El administrador registra el avance del certificado oficial. */
  async updateTramite(id: string, dto: { estado: TramiteEstado; folio_oficial?: string; fecha_expedicion?: string; fecha_entrega?: string }): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.patch(`/certificate-requests/${id}/tramite`, dto, this.token()));
      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, error: this.extractError(err) };
    }
  }

  /** QA-0145: el administrador corrige un folio CONOCER mal capturado, con motivo. */
  async corregirFolio(id: string, folio_oficial: string, motivo: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.patch(`/certificate-requests/${id}/folio`, { folio_oficial, motivo }, this.token()));
      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, error: this.extractError(err) };
    }
  }

  /** Aprobar envía el trámite a la ECE/OC; rechazar solo cierra el trámite. */
  async reviewRequest(id: string, approve: boolean, notes?: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.patch(`/certificate-requests/${id}/review`, { approve, notes }, this.token()));
      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, error: this.extractError(err) };
    }
  }

  async list(filters?: { participant_id?: string; course_id?: string }): Promise<Certificate[]> {
    const params: string[] = [];
    if (filters?.participant_id) params.push(`participant_id=${filters.participant_id}`);
    if (filters?.course_id) params.push(`course_id=${filters.course_id}`);
    const qs = params.length ? `?${params.join('&')}` : '';
    try { return await firstValueFrom(this.api.get<Certificate[]>(`/certificates${qs}`, this.token())); }
    catch (err: unknown) { throw new Error(this.extractError(err)); }
  }

  async listMine(): Promise<Certificate[]> {
    try { return await firstValueFrom(this.api.get<Certificate[]>('/certificates/mine', this.token())); }
    catch { return []; }
  }

  async revoke(id: string, reason?: string): Promise<boolean> {
    try { await firstValueFrom(this.api.patch(`/certificates/${id}/revoke`, { reason }, this.token())); return true; }
    catch { return false; }
  }

  /** PDF del certificado vigente (público, igual que la verificación): se abre en otra pestaña. */
  pdfUrl(ref: string): string { return `${environment.apiUrl}/certificates/pdf/${encodeURIComponent(ref)}`; }

  /** Pública, no requiere sesión. */
  async verify(ref: string): Promise<CertificateVerification> {
    try { return await firstValueFrom(this.api.get<CertificateVerification>(`/certificates/verify/${encodeURIComponent(ref)}`)); }
    catch (err) { return { valid: false, error: apiErrorMessage(err) }; }
  }

  async listValidationLogs(): Promise<ValidationLogEntry[]> {
    try { return await firstValueFrom(this.api.get<ValidationLogEntry[]>('/certificates/validation-logs', this.token())); }
    catch { return []; }
  }

  private extractError(err: unknown): string {
    return apiErrorMessage(err);
  }
}
