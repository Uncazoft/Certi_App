import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { AuthService } from './auth.service';

export interface PendingEstandar {
  id: string;
  codigo: string;
  nombre: string;
}

/** Resultado de elegir una certificación en el catálogo público. */
export type EstandarSelection = 'requires-auth' | 'not-candidate' | 'redirected';

/**
 * Recuerda el estándar que un visitante sin sesión eligió en el catálogo
 * público, para que tras iniciar sesión o registrarse se le abra
 * directamente la Ficha de Registro de esa certificación. Se guarda en
 * sessionStorage para sobrevivir el ir y venir entre /login y /registro.
 */
@Injectable({ providedIn: 'root' })
export class PendingEstandarService {
  private readonly KEY = 'pending_estandar';
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /**
   * Clic en una certificación del catálogo público:
   *  - sin sesión → 'requires-auth' (la página muestra registrarse / iniciar sesión)
   *  - candidato → se le lleva directo a su Ficha de Registro
   *  - otro rol → 'not-candidate'
   */
  select(e: PendingEstandar): EstandarSelection {
    if (!this.auth.isAuthenticated()) return 'requires-auth';
    if (!this.auth.isCandidato()) return 'not-candidate';
    this.set(e);
    this.router.navigate(['/dashboard']);
    return 'redirected';
  }

  /** Desde el aviso de "registrarse / iniciar sesión": recuerda el estándar y manda al formulario. */
  continueTo(target: 'login' | 'registro', e: PendingEstandar): void {
    this.set(e);
    this.router.navigate([target === 'login' ? '/login' : '/registro']);
  }

  set(e: PendingEstandar): void {
    if (!this.isBrowser) return;
    try { sessionStorage.setItem(this.KEY, JSON.stringify({ id: e.id, codigo: e.codigo, nombre: e.nombre })); }
    catch { /* almacenamiento no disponible — el flujo sigue sin preselección */ }
  }

  get(): PendingEstandar | null {
    if (!this.isBrowser) return null;
    try {
      const raw = sessionStorage.getItem(this.KEY);
      return raw ? (JSON.parse(raw) as PendingEstandar) : null;
    } catch {
      return null;
    }
  }

  /** Lee y borra — se consume una sola vez al entrar al dashboard. */
  consume(): PendingEstandar | null {
    const value = this.get();
    this.clear();
    return value;
  }

  clear(): void {
    if (!this.isBrowser) return;
    try { sessionStorage.removeItem(this.KEY); } catch { /* noop */ }
  }
}
