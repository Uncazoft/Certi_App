import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { apiErrorMessage } from '../utils/api-error';
import { IntentosService, Intento, conIntento } from './intentos';

export type EvidenceStatus = 'pendiente' | 'validada' | 'rechazada' | 'requiere_correccion';

export interface Evidence {
  id: string;
  process_id: string;
  evidence_type: string;
  description: string | null;
  file_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  captured_at: string;
  uploaded_by: string;
  status: EvidenceStatus;
  notes: string | null;
  created_at: string;
  /** Producto (lista de cotejo) al que corresponde. */
  guia_id?: string | null;
}

export type EstadoBandeja = 'pendiente' | 'requiere_correccion' | 'rechazada';

/** Fila de GET /api/evidencias/bandeja (conocer_serve/src/evidences). */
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
  status: EvidenceStatus;
  notes: string | null;
  created_at: string;
  /** La recopilación ya se cerró: el evaluador ya no puede cambiarla. */
  bloqueada: boolean;
}

@Injectable({ providedIn: 'root' })
export class EvidencesService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly intentos = inject(IntentosService);
  private token() { return this.auth.getToken() ?? ''; }

  async list(processId: string): Promise<Evidence[]> {
    try { return await firstValueFrom(this.api.get<Evidence[]>(`/certification-process/${processId}/evidences`, this.token())); }
    catch { return []; }
  }

  /**
   * `intento`: clave de idempotencia; por defecto, una por archivo (mismo nombre,
   * tamaño y fecha), así reintentar la misma subida tras un corte no la duplica.
   */
  async upload(processId: string, file: File, evidenceType: string, description?: string, guiaId?: string, intento?: Intento): Promise<{ ok: boolean; id?: string; error?: string }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('evidence_type', evidenceType);
    if (description) fd.append('description', description);
    if (guiaId) fd.append('guia_id', guiaId);
    try {
      const created = await firstValueFrom(this.api.postFormData<{ id: string }>(`/certification-process/${processId}/evidences`, fd, this.token(),
        conIntento(intento ?? this.intentos.para(`subida:${processId}:${evidenceType}:${file.name}:${file.size}:${file.lastModified}`))));
      return { ok: true, id: created.id };
    } catch (err: unknown) { return { ok: false, error: this.extractError(err) }; }
  }

  async getUrl(processId: string, id: string): Promise<string | null> {
    try {
      const res = await firstValueFrom(this.api.get<{ url: string }>(`/certification-process/${processId}/evidences/${id}/url`, this.token()));
      return res.url;
    } catch { return null; }
  }

  async review(processId: string, id: string, status: EvidenceStatus, notes?: string): Promise<boolean> {
    try {
      await firstValueFrom(this.api.patch(`/certification-process/${processId}/evidences/${id}`, { status, notes }, this.token()));
      return true;
    } catch { return false; }
  }

  /** Evidencias de todos los expedientes del evaluador. @throws Error con el mensaje del backend. */
  async bandeja(estado: EstadoBandeja = 'pendiente'): Promise<{ items: ItemBandeja[]; truncado: boolean }> {
    try { return await firstValueFrom(this.api.get<{ items: ItemBandeja[]; truncado: boolean }>(`/evidencias/bandeja?estado=${estado}`, this.token())); }
    catch (err: unknown) { throw new Error(this.extractError(err)); }
  }

  /** Como `review`, pero con el motivo cuando falla. */
  async revisar(processId: string, id: string, status: Exclude<EvidenceStatus, 'pendiente'>, notes?: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.patch(`/certification-process/${processId}/evidences/${id}`, { status, ...(notes ? { notes } : {}) }, this.token()));
      return { ok: true };
    } catch (err: unknown) { return { ok: false, error: this.extractError(err) }; }
  }

  async remove(processId: string, id: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.delete(`/certification-process/${processId}/evidences/${id}`, this.token()));
      return { ok: true };
    } catch (err: unknown) { return { ok: false, error: this.extractError(err) }; }
  }

  private extractError(err: unknown): string {
    return apiErrorMessage(err);
  }
}
