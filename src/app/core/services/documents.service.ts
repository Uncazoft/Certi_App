import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

export interface CandidateDocument {
  id: string;
  participant_id: string | null;
  type: string;
  file_path: string;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  status: 'pending' | 'validated' | 'rejected';
  reviewed_by: string | null;
  observaciones?: string | null;
  uploaded_at: string;
  participants?: { id: string; full_name: string; email: string } | null;
}

export type DocRequirement = 'required' | 'optional' | undefined;

export const DOCUMENT_TYPES: { value: string; label: string; requirement?: DocRequirement }[] = [
  { value: 'INE', label: 'Identificación oficial (INE)', requirement: 'required' },
  { value: 'COMPROBANTE_DOMICILIO', label: 'Comprobante de domicilio' },
  { value: 'CURP', label: 'CURP', requirement: 'required' },
  { value: 'COMPROBANTE_ESTUDIOS', label: 'Comprobante de estudios', requirement: 'optional' },
  { value: 'FOTOGRAFIA', label: 'Fotografía', requirement: 'required' },
  { value: 'CURRICULUM', label: 'Currículum vitae', requirement: 'optional' },
  { value: 'OTRO', label: 'Otro' },
];

/** Respuesta de GET /documents/requeridos. */
export interface DocumentosRequeridos {
  requeridos: string[];
  /** Sin subir (o rechazados): impiden enviar la Ficha de Registro. */
  falta_subir: string[];
  /** Sin validar por la administración: impiden entrar a un grupo. */
  falta_validar: string[];
  /** De los que faltan, los rechazados por la administración y su motivo. */
  rechazados?: { type: string; motivo: string | null }[];
}

@Injectable({ providedIn: 'root' })
export class DocumentsService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private token() { return this.auth.getToken() ?? ''; }

  private errorMessage(err: any, fallback: string): string {
    const backendMsg = err?.error?.message;
    return Array.isArray(backendMsg) ? backendMsg.join(', ') : (backendMsg || err?.message || fallback);
  }

  /**
   * @throws Error con el mensaje real del backend si la carga falla — antes
   *   se tragaba el error y devolvía `[]`, que en la UI se ve idéntico a
   *   "no hay documentos" y esconde el problema real (igual que pasó con
   *   la lista de usuarios).
   */
  async list(participantId?: string): Promise<CandidateDocument[]> {
    const qs = participantId ? `?participant_id=${participantId}` : '';
    try { return await firstValueFrom(this.api.get<CandidateDocument[]>(`/documents${qs}`, this.token())); }
    catch (err: any) { throw new Error(this.errorMessage(err, 'No se pudo cargar la lista de documentos.')); }
  }

  /** Obligatorios que faltan (lo decide el servidor, el mismo que bloquea la ficha y los grupos). */
  async requeridos(): Promise<DocumentosRequeridos> {
    try { return await firstValueFrom(this.api.get<DocumentosRequeridos>('/documents/requeridos', this.token())); }
    catch (err: any) { throw new Error(this.errorMessage(err, 'No se pudo revisar tus documentos.')); }
  }

  /** @throws Error con el mensaje real del backend si la subida falla. */
  async uploadSelf(type: string, file: File): Promise<CandidateDocument> {
    const fd = new FormData();
    fd.append('type', type);
    fd.append('file', file);
    try { return await firstValueFrom(this.api.postFormData<CandidateDocument>('/documents/self', fd, this.token())); }
    catch (err: any) { throw new Error(this.errorMessage(err, 'No se pudo subir el documento.')); }
  }

  async uploadForParticipant(participantId: string, type: string, file: File): Promise<CandidateDocument | null> {
    const fd = new FormData();
    fd.append('type', type);
    fd.append('participant_id', participantId);
    fd.append('file', file);
    try { return await firstValueFrom(this.api.postFormData<CandidateDocument>('/documents', fd, this.token())); }
    catch { return null; }
  }

  async getUrl(id: string): Promise<string | null> {
    try {
      const res = await firstValueFrom(this.api.get<{ url: string }>(`/documents/${id}/url`, this.token()));
      return res.url;
    } catch { return null; }
  }

  async updateStatus(id: string, status: 'validated' | 'rejected', observaciones?: string): Promise<CandidateDocument | null> {
    try { return await firstValueFrom(this.api.patch<CandidateDocument>(`/documents/${id}/status`, { status, observaciones }, this.token())); }
    catch { return null; }
  }

  async remove(id: string): Promise<boolean> {
    try { await firstValueFrom(this.api.delete(`/documents/${id}`, this.token())); return true; }
    catch { return false; }
  }

  typeLabel(type: string): string {
    return DOCUMENT_TYPES.find(t => t.value === type)?.label ?? type;
  }
}
