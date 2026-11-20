import { Component, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { filter } from 'rxjs';

/**
 * La app instalada (service worker) se queda con la versión que descargó. Al
 * publicarse una nueva, se descarga sola y aquí se ofrece cargarla; no se
 * recarga sin preguntar para no perder lo que se esté escribiendo.
 */
@Component({
  selector: 'app-nueva-version',
  standalone: true,
  template: `
    @if (lista()) {
      <div class="nv" role="status">
        <span>Hay una versión nueva de la aplicación.</span>
        <button type="button" (click)="recargar()">Actualizar</button>
      </div>
    }
  `,
  styles: [`
    .nv { position: fixed; left: 50%; bottom: 1rem; transform: translateX(-50%); z-index: 1000; display: flex; gap: .75rem; align-items: center;
      max-width: calc(100vw - 32px); padding: .6rem .9rem; border-radius: 10px; background: #0f766e; color: #fff; box-shadow: 0 6px 20px rgba(0,0,0,.2); font-size: .92rem; }
    button { background: #fff; color: #0f766e; border: 0; border-radius: 6px; padding: .35rem .8rem; font: inherit; font-weight: 600; cursor: pointer; }
    button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  `],
})
export class NuevaVersionComponent {
  // Opcional: sin provideServiceWorker (pruebas) el aviso simplemente no aparece.
  private readonly sw = inject(SwUpdate, { optional: true });
  readonly lista = signal(false);

  constructor() {
    if (!this.sw?.isEnabled) return;
    this.sw.versionUpdates.pipe(filter(e => e.type === 'VERSION_READY')).subscribe(() => this.lista.set(true));
    // La versión guardada quedó inservible (p. ej. se borró parte de la caché): solo queda recargar.
    this.sw.unrecoverable.subscribe(() => location.reload());
  }

  recargar() {
    void this.sw?.activateUpdate().then(() => location.reload());
  }
}
