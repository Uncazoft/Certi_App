import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

export interface EvaluatorDocument {
  id: string;
  user_id: string;
  type: string;
  file_name: string;
  status: 'pending' | 'validated' | 'rejected';
  motivo_rechazo: string | null;
  uploaded_at: string;
}

/** Documentos que pide la ECE a un evaluador. `multiple` admite varios archivos; los demás se reemplazan. */
export const EVALUATOR_DOCUMENT_TYPES: { value: string; label: string; multiple?: boolean; hint?: string }[] = [
  { value: 'INE', label: 'Identificación oficial (INE)' },
  { value: 'CURP', label: 'CURP' },
  { value: 'FOTOGRAFIA', label: 'Fotografía digital' },
  { value: 'CURRICULUM', label: 'Currículum vitae' },
  { value: 'CONSTANCIA_ESTUDIOS', label: 'Constancias de estudios', multiple: true },
  { value: 'CERTIFICADO', label: 'Certificados', multiple: true },
  { value: 'SITUACION_FISCAL', label: 'Constancia de situación fiscal' },
  { value: 'DATOS_BANCARIOS', label: 'Datos bancarios', hint: 'Sube la carátula de tu estado de cuenta. Solo la ve administración.' },
];

export const EVALUATOR_DOC_STATUS_LABEL: Record<string, string> = { pending: 'En revisión', validated: 'Validado', rejected: 'Rechazado' };

/** Tipos que aún no tienen un documento validado. */
export function evaluatorDocsPendientes(docs: EvaluatorDocument[]): { value: string; label: string }[] {
  return EVALUATOR_DOCUMENT_TYPES.filter(t => !docs.some(d => d.type === t.value && d.status === 'validated'));
}

@Injectable({ providedIn: 'root' })
export class EvaluatorDocumentsService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private token() { return this.auth.getToken() ?? ''; }

  async listMine(): Promise<EvaluatorDocument[]> {
    try { return await firstValueFrom(this.api.get<EvaluatorDocument[]>('/evaluator-documents/mine', this.token())); }
    catch { return []; }
  }

  async listFor(userId: string): Promise<EvaluatorDocument[]> {
    try { return await firstValueFrom(this.api.get<EvaluatorDocument[]>(`/evaluator-documents/user/${userId}`, this.token())); }
    catch { return []; }
  }

  async upload(type: string, file: File): Promise<{ ok: boolean; error?: string }> {
    const fd = new FormData();
    fd.append('type', type);
    fd.append('file', file);
    try {
      await firstValueFrom(this.api.postFormData('/evaluator-documents', fd, this.token()));
      return { ok: true };
    } catch (err: any) { return { ok: false, error: this.message(err) }; }
  }

  async getUrl(id: string): Promise<string | null> {
    try { return (await firstValueFrom(this.api.get<{ url: string }>(`/evaluator-documents/${id}/url`, this.token()))).url; }
    catch { return null; }
  }

  async review(id: string, status: 'validated' | 'rejected', motivo?: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.patch(`/evaluator-documents/${id}/review`, { status, motivo }, this.token()));
      return { ok: true };
    } catch (err: any) { return { ok: false, error: this.message(err) }; }
  }

  async remove(id: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.delete(`/evaluator-documents/${id}`, this.token()));
      return { ok: true };
    } catch (err: any) { return { ok: false, error: this.message(err) }; }
  }

  private message(err: any): string {
    const msg = err?.error?.message;
    return Array.isArray(msg) ? msg.join(', ') : (msg ?? 'Ocurrió un error. Intenta de nuevo.');
  }
}
