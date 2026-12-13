import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

/** Nombre con el que se instala la app (igual que MARCAS en conocer_serve/src/configuracion). */
export type Marca = 'conocer' | 'baikal';
export const MARCAS: Record<Marca, { nombre: string; corto: string }> = {
  conocer: { nombre: 'CONOCER — Casa Certificadora de Competencias Laborales', corto: 'CONOCER' },
  baikal: { nombre: 'BAIKAL ESTRATEGIA', corto: 'BAIKAL' },
};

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
  /** App instalable (PWA). */
  app: { marca: Marca };
}

/** Un backend anterior no manda la marca: BAIKAL ESTRATEGIA, la empresa. */
function normalizar(c: ConfiguracionPublica): ConfiguracionPublica {
  return { ...c, app: { marca: c.app?.marca === 'conocer' ? 'conocer' : 'baikal' } };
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
  app: { marca: 'baikal' },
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
      .then((c) => { c = normalizar(c); this.publica.set(c); this.aplicarMarca(c.app.marca); return c; })
      .catch(() => this.publica())
      .finally(() => { this.pendiente = null; });
    return this.pendiente;
  }

  /** @throws Error con el mensaje del backend. */
  async obtener(): Promise<ConfiguracionAdmin> {
    const r = await firstValueFrom(this.api.get<ConfiguracionAdmin>('/configuracion', this.auth.getToken() ?? ''));
    return { ...r, config: normalizar(r.config) };
  }

  /** @throws Error con el mensaje del backend. */
  async guardar(config: ConfiguracionPublica, motivo: string): Promise<ConfiguracionPublica> {
    const r = normalizar(await firstValueFrom(this.api.put<ConfiguracionPublica>('/configuracion', { ...config, motivo }, this.auth.getToken() ?? '')));
    this.publica.set(r);
    this.aplicarMarca(r.app.marca);
    return r;
  }

  /**
   * Nombre bajo el ícono al instalar en iPhone (Safari lo toma de esta etiqueta,
   * no del manifest). Android y Chrome lo toman del manifest del backend.
   */
  private aplicarMarca(marca: Marca) {
    if (!this.isBrowser) return;
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', MARCAS[marca].corto);
  }
}
