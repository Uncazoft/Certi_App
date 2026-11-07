import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

/** Tipos de /api/configuracion (conocer_serve/src/configuracion). */
export interface ConfiguracionPublica {
  mantenimiento: { activo: boolean; mensaje: string; hasta: string | null };
  modulos: {
    registroPublico: boolean; cotizaciones: boolean; verificacionPublica: boolean;
    /** Evaluación presencial sin señal (cola en el dispositivo). */
    evaluacionSinConexion: boolean;
    /** El evaluador puede guardar y reutilizar su firma. */
    firmaGuardada: boolean;
    /** Avisos automáticos antes de cada evaluación. */
    recordatoriosCandidato: boolean;
  };
}
export interface CambioConfiguracion {
  id: number;
  created_at: string;
  new_data: (ConfiguracionPublica & { motivo?: string; cambios?: string[] }) | null;
  users: { full_name: string } | null;
}
export interface ConfiguracionAdmin {
  config: ConfiguracionPublica;
  /** false = falta la migración: se usan los valores por defecto y no se puede guardar. */
  disponible: boolean;
  historial: CambioConfiguracion[];
}

/** Todo encendido y sin mantenimiento: lo que rige si el servidor no responde. */
const POR_DEFECTO: ConfiguracionPublica = {
  mantenimiento: { activo: false, mensaje: '', hasta: null },
  modulos: { registroPublico: true, cotizaciones: true, verificacionPublica: true, evaluacionSinConexion: true, firmaGuardada: false, recordatoriosCandidato: true },
};

@Injectable({ providedIn: 'root' })
export class ConfiguracionService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  /** Última configuración pública conocida. */
  readonly publica = signal<ConfiguracionPublica>(POR_DEFECTO);
  private pendiente: Promise<ConfiguracionPublica> | null = null;

  /**
   * Configuración pública (sin sesión). Si falla, se queda con la última
   * conocida: el backend es quien de verdad aplica las reglas.
   */
  cargarPublica(): Promise<ConfiguracionPublica> {
    if (!this.isBrowser) return Promise.resolve(this.publica());
    this.pendiente ??= firstValueFrom(this.api.get<ConfiguracionPublica>('/configuracion/publica'))
      .then((c) => { this.publica.set(c); return c; })
      .catch(() => this.publica())
      .finally(() => { this.pendiente = null; });
    return this.pendiente;
  }

  /** @throws Error con el mensaje del backend. */
  async obtener(): Promise<ConfiguracionAdmin> {
    return firstValueFrom(this.api.get<ConfiguracionAdmin>('/configuracion', this.auth.getToken() ?? ''));
  }

  /** @throws Error con el mensaje del backend. */
  async guardar(config: ConfiguracionPublica, motivo: string): Promise<ConfiguracionPublica> {
    const r = await firstValueFrom(this.api.put<ConfiguracionPublica>('/configuracion', { ...config, motivo }, this.auth.getToken() ?? ''));
    this.publica.set(r);
    return r;
  }
}
