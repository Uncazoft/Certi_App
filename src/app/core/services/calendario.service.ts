import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

/** Tipos de GET /api/calendario (conocer_serve/src/calendario). */
export type TipoEvento = 'evaluacion' | 'presentacion' | 'actividad' | 'sesion';
export interface EventoCalendario {
  id: string;
  tipo: TipoEvento;
  fecha: string;
  horario: string | null;
  lugar: string | null;
  titulo: string;
  detalle: string | null;
  process_id: string;
  folio: string;
  candidato: string | null;
  evaluador: string | null;
  estandar: string | null;
  /** propuesto: el candidato aún no acepta el plan (la fecha puede cambiar). */
  plan: string;
}

@Injectable({ providedIn: 'root' })
export class CalendarioService {
  private readonly api = inject(ApiService);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private t() { return this.auth.getToken() ?? ''; }

  /** @throws Error (HttpErrorResponse) con el mensaje del backend. */
  eventos(desde: string, hasta: string, evaluadorId?: string): Promise<EventoCalendario[]> {
    const qs = new URLSearchParams({ desde, hasta, ...(evaluadorId ? { evaluador_id: evaluadorId } : {}) });
    return firstValueFrom(this.api.get<EventoCalendario[]>(`/calendario?${qs}`, this.t()));
  }

  /** Descarga el .ics para agregarlo a Google Calendar, Outlook o el calendario del teléfono. */
  async descargarIcs(): Promise<boolean> {
    try {
      const headers = new HttpHeaders({ Authorization: `Bearer ${this.t()}` });
      const blob = await firstValueFrom(this.http.get(`${environment.apiUrl}/calendario/ics`, { headers, responseType: 'blob' }));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'certiapp-evaluaciones.ics';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch { return false; }
  }
}
