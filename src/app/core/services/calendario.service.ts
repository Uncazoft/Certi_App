import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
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
  private readonly auth = inject(AuthService);
  private t() { return this.auth.getToken() ?? ''; }

  /** @throws Error (HttpErrorResponse) con el mensaje del backend. */
  eventos(desde: string, hasta: string, evaluadorId?: string): Promise<EventoCalendario[]> {
    const qs = new URLSearchParams({ desde, hasta, ...(evaluadorId ? { evaluador_id: evaluadorId } : {}) });
    return firstValueFrom(this.api.get<EventoCalendario[]>(`/calendario?${qs}`, this.t()));
  }
}
