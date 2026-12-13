import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

/** Tipos de GET /api/sistema/estado (conocer_serve/src/sistema). */
export interface Alerta { nivel: 'critico' | 'atencion'; mensaje: string }
export interface Conteo { valor: string; veces: number }

export interface EstadoSistema {
  generadoEn: string;
  estadoGeneral: 'ok' | 'atencion' | 'critico';
  alertas: Alerta[];
  /** Acciones críticas que esperan la aprobación de este super admin. */
  aprobacionesPendientes?: number;
  api: {
    version: string | null; node: string; entorno: string; activoDesde: string; uptimeSegundos: number;
    memoriaMb: { rss: number; heapUsado: number; heapTotal: number };
  };
  baseDatos: { ok: boolean; latenciaMs: number; error: string | null };
  usuarios: { total: number; activos: number; inactivos: number; nuevos7d: number; porRol: Record<string, number> };
  procesos: Record<string, number>;
  almacenamiento: { porTipo: { nombre: string; archivos: number; bytes: number }[]; nota: string };
  seguridad: {
    loginsExitosos: { h24: number; d7: number };
    loginsFallidos: { h24: number; d7: number };
    bloqueos: { h24: number; d7: number };
    cuentasConMasFallos: Conteo[];
    ipsConMasFallos: Conteo[];
    cambiosSensibles: { accion: string; quien: string | null; entidad: string | null; fecha: string }[];
  };
  actividad: {
    porDia: { dia: string; acciones: number; accesos: number }[];
    principales: { accion: string; veces: number }[];
  };
  auditoriaParcial: boolean;
  limitaciones: { area: string; motivo: string }[];
}

export interface Hallazgo {
  clave: string; titulo: string; severidad: 'alta' | 'media' | 'info'; total: number;
  ejemplos: { id: string; texto: string }[]; comoResolver: string;
}
export interface RevisionIntegridad {
  generadoEn: string; revisados: Record<string, number>; parcial: boolean; errores: string[];
  hallazgos: Hallazgo[]; limitaciones: string[];
}

@Injectable({ providedIn: 'root' })
export class SistemaService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  /** @throws Error para que la vista distinga un fallo de carga de un sistema sin datos. */
  async estado(): Promise<EstadoSistema> {
    return firstValueFrom(this.api.get<EstadoSistema>('/sistema/estado', this.auth.getToken() ?? ''));
  }

  /** Revisión de integridad (solo lectura). @throws Error con el motivo del backend. */
  async integridad(): Promise<RevisionIntegridad> {
    return firstValueFrom(this.api.get<RevisionIntegridad>('/sistema/integridad', this.auth.getToken() ?? ''));
  }

  /** Cierra todas las sesiones de un usuario. @throws Error con el motivo del backend. */
  async revocarSesionesUsuario(userId: string, motivo: string): Promise<{ message: string }> {
    return firstValueFrom(this.api.post<{ message: string }>(`/users/${userId}/revoke-sessions`, { motivo }, this.auth.getToken() ?? ''));
  }

  /** Emergencia: cierra las sesiones de todos menos la propia. @throws Error con el motivo del backend. */
  async revocarTodas(password: string, motivo: string): Promise<{ usuarios: number; message: string }> {
    return firstValueFrom(this.api.post<{ usuarios: number; message: string }>('/sistema/revocar-sesiones', { password, motivo }, this.auth.getToken() ?? ''));
  }
}
