import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

/** Tipos de /api/aprobaciones (conocer_serve/src/aprobaciones). */
export interface SolicitudAprobacion {
  id: string;
  action: 'USER_DELETE' | 'GLOBAL_REVOKE' | 'GRANT_SUPER_ADMIN';
  resumen: string;
  motivo: string;
  status: 'pendiente' | 'ejecutando' | 'ejecutada' | 'fallida' | 'rechazada' | 'cancelada' | 'vencida';
  requested_by: string;
  decided_by: string | null;
  decided_at: string | null;
  expires_at: string;
  created_at: string;
  result: { message?: string; error?: string; motivo_rechazo?: string } | null;
  solicitante: { full_name: string; email: string } | null;
  aprobador: { full_name: string; email: string } | null;
}

@Injectable({ providedIn: 'root' })
export class AprobacionesService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private t() { return this.auth.getToken() ?? ''; }

  /** @throws Error con el mensaje del backend. */
  listar(): Promise<{ disponible: boolean; solicitudes: SolicitudAprobacion[] }> {
    return firstValueFrom(this.api.get('/aprobaciones', this.t()));
  }
  aprobar(id: string, password: string): Promise<{ message: string }> {
    return firstValueFrom(this.api.post(`/aprobaciones/${id}/aprobar`, { password }, this.t()));
  }
  rechazar(id: string, motivo: string): Promise<{ message: string }> {
    return firstValueFrom(this.api.post(`/aprobaciones/${id}/rechazar`, { motivo }, this.t()));
  }
  cancelar(id: string): Promise<{ message: string }> {
    return firstValueFrom(this.api.post(`/aprobaciones/${id}/cancelar`, {}, this.t()));
  }
}
