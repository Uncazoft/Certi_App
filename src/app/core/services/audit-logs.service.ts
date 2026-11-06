import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { apiErrorMessage } from '../utils/api-error';

/** Fila de public.audit_logs tal como la devuelve GET /audit-logs (nombres reales de columnas). */
export interface AuditLogEntry {
  id: number;
  user_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  new_data: Record<string, unknown> | null;
  old_data: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
  users?: { id: string; full_name: string; email: string } | null;
}

/** Filtros de la bitácora; todos opcionales. Fechas YYYY-MM-DD. */
export interface FiltrosAuditoria {
  accion?: string;
  entidad?: string;
  usuario?: string;
  ip?: string;
  desde?: string;
  hasta?: string;
}

@Injectable({ providedIn: 'root' })
export class AuditLogsService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private token() { return this.auth.getToken() ?? ''; }

  /** @throws Error con el mensaje del backend. */
  async list(limit = 100, offset = 0, filtros: FiltrosAuditoria = {}): Promise<AuditLogEntry[]> {
    try {
      const qs = this.params(filtros).set('limit', limit).set('offset', offset).toString();
      return await firstValueFrom(this.api.get<AuditLogEntry[]>(`/audit-logs?${qs}`, this.token()));
    } catch (err: unknown) { throw new Error(apiErrorMessage(err)); }
  }

  /** Descarga la bitácora filtrada en CSV. @throws Error con el mensaje del backend. */
  async exportarCsv(filtros: FiltrosAuditoria = {}): Promise<void> {
    try {
      const headers = new HttpHeaders({ Authorization: `Bearer ${this.token()}` });
      const blob = await firstValueFrom(this.http.get(`${environment.apiUrl}/audit-logs/export.csv`, {
        headers, params: this.params(filtros), responseType: 'blob',
      }));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `auditoria-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: unknown) { throw new Error(apiErrorMessage(err)); }
  }

  private params(f: FiltrosAuditoria): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(f)) if (v) p = p.set(k, String(v).trim());
    return p;
  }
}
