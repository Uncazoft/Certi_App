import { Injectable, computed, inject, signal } from '@angular/core';
import { Location } from '@angular/common';

/**
 * Modo enfoque del panel: mientras un expediente está abierto dentro del
 * panel, el menú lateral se oculta para dejarle todo el ancho, y vuelve como
 * cajón encima de las fases con el botón "Menú del panel".
 *
 * También guarda en la URL qué expediente y qué etapa están abiertos
 * (?exp=…&etapa=…) para que una recarga vuelva al mismo lugar.
 */
@Injectable({ providedIn: 'root' })
export class PanelLayoutService {
  private readonly location = inject(Location);
  private readonly abiertos = signal(0);
  /** Hay un expediente abierto dentro del panel. */
  readonly enfoque = computed(() => this.abiertos() > 0);
  /** El menú del panel está desplegado como cajón (solo en modo enfoque). */
  readonly menuAbierto = signal(false);

  abrirExpediente() { this.abiertos.update(n => n + 1); }
  cerrarExpediente() {
    this.abiertos.update(n => Math.max(0, n - 1));
    if (!this.enfoque()) this.menuAbierto.set(false);
  }
  alternarMenu() { this.menuAbierto.update(v => !v); }
  cerrarMenu() { this.menuAbierto.set(false); }

  /** Expediente que estaba abierto según la URL (para restaurarlo al recargar). */
  expedienteEnUrl(): string | null { return this.param('exp'); }

  /** Lee un parámetro de la URL actual del navegador. */
  param(nombre: string): string | null {
    const q = this.location.path().split('?')[1] ?? '';
    return new URLSearchParams(q.split('#')[0]).get(nombre);
  }

  /**
   * Cambia parámetros de la URL sin navegar (replaceState): no recarga la
   * vista ni agrega entradas al historial. null quita el parámetro.
   */
  fijarParams(cambios: Record<string, string | null>) {
    const [ruta, resto = ''] = this.location.path().split('?');
    const p = new URLSearchParams(resto.split('#')[0]);
    for (const [k, v] of Object.entries(cambios)) {
      if (v == null) p.delete(k); else p.set(k, v);
    }
    this.location.replaceState(ruta, p.toString());
  }
}
