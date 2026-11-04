import { Injectable, computed, signal } from '@angular/core';

/**
 * Modo enfoque del panel: mientras un expediente está abierto dentro del
 * panel, el menú lateral se oculta para dejarle todo el ancho, y vuelve como
 * cajón encima de las fases con el botón "Menú del panel".
 */
@Injectable({ providedIn: 'root' })
export class PanelLayoutService {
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
}
