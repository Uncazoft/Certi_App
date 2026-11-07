import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

/** Tipos de GET /api/users/:id/accesos (conocer_serve/src/users). */
export interface EventoAcceso {
  id: number | string;
  accion: string;
  fecha: string;
  ip: string | null;
  /** Quién lo hizo, si no fue la propia persona. */
  por: string | null;
  detalle: string | null;
}
export interface HistorialAccesos {
  usuario: { id: string; email: string; full_name: string; is_active: boolean };
  ultimoAcceso: EventoAcceso | null;
  fallos7d: number;
  ips7d: string[];
  bloqueo: { fallosRecientes: number; bloqueada: boolean; desbloqueaEn: string | null };
  sesionesCerradasDesde: string | null;
  eventos: EventoAcceso[];
  errores: string[];
}

@Injectable({ providedIn: 'root' })
export class AccesosService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private t() { return this.auth.getToken() ?? ''; }

  /** @throws Error con el mensaje del backend. */
  historial(userId: string): Promise<HistorialAccesos> {
    return firstValueFrom(this.api.get<HistorialAccesos>(`/users/${userId}/accesos`, this.t()));
  }
  desbloquear(userId: string): Promise<{ message: string }> {
    return firstValueFrom(this.api.post<{ message: string }>(`/users/${userId}/desbloquear`, {}, this.t()));
  }
}
