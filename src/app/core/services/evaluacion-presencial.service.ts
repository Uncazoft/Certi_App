import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

/** Tipos de /api/evaluacion-presencial (conocer_serve/src/evaluacion-presencial). */
export type EstadoAsistencia = 'presente' | 'tarde' | 'ausente';

export interface RegistroAsistencia {
  fecha: string;
  estado: EstadoAsistencia;
  hora: string | null;
  nota: string | null;
  capturado_at: string;
  registrado_at: string;
}

export interface CandidatoDia {
  process_id: string;
  folio: string;
  candidato: string | null;
  correo: string | null;
  estandar: { codigo: string; nombre: string } | null;
  plan: string;
  lugar: string | null;
  horario: string | null;
  modalidad: string | null;
  asistencia: RegistroAsistencia | null;
  fotos: number;
  /** Si es de un grupo, las fotos de la evaluación se suben en el grupo. */
  grupo_id: string | null;
}

/** Grupo con candidatos este día: sus fotos de la evaluación se suben una sola vez. */
export interface GrupoDia { id: string; nombre: string; fotos: number; puede_subir: boolean }

export interface OpcionesPresencial { sinConexion: boolean; firmaGuardada: boolean }

export interface DiaPresencial {
  fecha: string;
  candidatos: CandidatoDia[];
  grupos: GrupoDia[];
  proximas: { fecha: string; total: number }[];
  opciones: OpcionesPresencial;
}

export interface AsistenciaBody { fecha: string; estado: EstadoAsistencia; hora?: string; nota?: string; capturado_at?: string }

@Injectable({ providedIn: 'root' })
export class EvaluacionPresencialService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private t() { return this.auth.getToken() ?? ''; }

  /** @throws Error (HttpErrorResponse) con el mensaje del backend. */
  dia(fecha: string): Promise<DiaPresencial> {
    return firstValueFrom(this.api.get<DiaPresencial>(`/evaluacion-presencial/dia?fecha=${encodeURIComponent(fecha)}`, this.t()));
  }
  opciones(): Promise<OpcionesPresencial> {
    return firstValueFrom(this.api.get<OpcionesPresencial>('/evaluacion-presencial/opciones', this.t()));
  }
  asistencia(processId: string, body: AsistenciaBody): Promise<{ guardado: boolean; motivo?: string; asistencia: RegistroAsistencia }> {
    return firstValueFrom(this.api.post(`/evaluacion-presencial/${processId}/asistencia`, body, this.t()));
  }
}

/**
 * Firma guardada del evaluador (opcional, según la configuración global).
 * Se carga una vez por sesión y la comparten los recuadros de firma.
 */
@Injectable({ providedIn: 'root' })
export class FirmaGuardadaService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private t() { return this.auth.getToken() ?? ''; }

  /** null: apagada o sin cargar; '' : habilitada pero sin firma; dataURL: la firma. */
  readonly firma = signal<string | null>(null);
  readonly habilitada = signal(false);
  readonly guardadaAt = signal<string | null>(null);
  private cargada: Promise<void> | null = null;

  /** Solo para evaluadores; si la opción está apagada, no hace nada. */
  cargar(forzar = false): Promise<void> {
    if (this.cargada && !forzar) return this.cargada;
    this.cargada = (async () => {
      const rol = this.auth.currentUser()?.role;
      if (rol !== 'EVALUADOR' && rol !== 'ADMIN' && rol !== 'SUPER_ADMIN') { this.habilitada.set(false); return; }
      try {
        const op = await firstValueFrom(this.api.get<OpcionesPresencial>('/evaluacion-presencial/opciones', this.t()));
        this.habilitada.set(op.firmaGuardada);
        if (!op.firmaGuardada) { this.firma.set(null); return; }
        const r = await firstValueFrom(this.api.get<{ firma: string | null; guardada_at: string | null }>('/evaluacion-presencial/firma', this.t()));
        this.firma.set(r.firma ?? '');
        this.guardadaAt.set(r.guardada_at);
      } catch {
        // Sin migración o sin conexión: el recuadro funciona como siempre (dibujar).
        this.firma.set(null);
      }
    })();
    return this.cargada;
  }

  /** @throws Error con el mensaje del backend. */
  async guardar(firma: string) {
    const r = await firstValueFrom(this.api.put<{ firma: string; guardada_at: string }>('/evaluacion-presencial/firma', { firma }, this.t()));
    this.firma.set(r.firma);
    this.guardadaAt.set(r.guardada_at);
  }

  async borrar() {
    await firstValueFrom(this.api.delete('/evaluacion-presencial/firma', this.t()));
    this.firma.set('');
    this.guardadaAt.set(null);
  }
}
