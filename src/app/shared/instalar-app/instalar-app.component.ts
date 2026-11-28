import { Component, computed, inject, signal } from '@angular/core';
import { InstalacionService } from '../../core/services/instalacion.service';

/**
 * "Instalar app" en el menú del panel. En Chrome, Edge y Android abre la
 * ventana de instalación; en iPhone explica cómo hacerlo desde Safari. Si la
 * app ya está instalada (o el navegador no lo permite) no se muestra.
 */
@Component({
  selector: 'app-instalar-app',
  standalone: true,
  template: `
    @if (visible()) {
      <button type="button" class="ia-btn" (click)="pulsar()" [attr.aria-expanded]="svc.esIOS() ? guia() : null" aria-controls="ia-guia">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3v12m0 0l-4-4m4 4l4-4M5 17v2a2 2 0 002 2h10a2 2 0 002-2v-2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        Instalar app
      </button>
      @if (guia()) {
        <div id="ia-guia" class="ia-guia" role="region" aria-label="Cómo instalar en iPhone">
          <strong>En iPhone o iPad</strong>
          <ol>
            <li>Abre esta página en <b>Safari</b>.</li>
            <li>Toca <b>Compartir</b> (el cuadro con la flecha hacia arriba).</li>
            <li>Elige <b>Agregar a pantalla de inicio</b> y toca <b>Agregar</b>.</li>
          </ol>
          <button type="button" class="ia-cerrar" (click)="guia.set(false)">Entendido</button>
        </div>
      }
    }
    @if (aviso()) { <p class="ia-aviso" role="status">{{ aviso() }}</p> }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: .5rem; }
    .ia-btn { display: flex; align-items: center; gap: .625rem; padding: .75rem .875rem; border-radius: var(--radius-md);
      border: 1px solid rgba(45, 212, 191, .35); background: rgba(45, 212, 191, .12); color: #5eead4;
      font: inherit; font-size: var(--fs-label); font-weight: 600; cursor: pointer; transition: background .2s; }
    .ia-btn:hover { background: rgba(45, 212, 191, .2); }
    .ia-btn:focus-visible, .ia-cerrar:focus-visible { outline: 2px solid #5eead4; outline-offset: 2px; }
    .ia-guia { padding: .75rem .875rem; border-radius: var(--radius-md); background: rgba(255, 255, 255, .06);
      border: 1px solid rgba(255, 255, 255, .12); color: var(--slate-200); font-size: var(--fs-body-sm); }
    .ia-guia strong { color: #fff; }
    .ia-guia ol { margin: .4rem 0 .6rem; padding-left: 1.1rem; display: flex; flex-direction: column; gap: .3rem; }
    .ia-cerrar { background: none; border: 1px solid rgba(255, 255, 255, .25); color: #fff; border-radius: var(--radius-sm);
      padding: .3rem .7rem; font: inherit; font-size: var(--fs-body-sm); cursor: pointer; }
    .ia-aviso { margin: 0; font-size: var(--fs-body-sm); color: #5eead4; }
  `],
})
export class InstalarAppComponent {
  protected readonly svc = inject(InstalacionService);
  readonly guia = signal(false);
  readonly aviso = signal('');
  readonly visible = computed(() => !this.svc.instalada() && (this.svc.puedeInstalar() || this.svc.esIOS()));

  async pulsar() {
    if (this.svc.esIOS() && !this.svc.puedeInstalar()) { this.guia.update(v => !v); return; }
    const aceptada = await this.svc.instalar();
    this.aviso.set(aceptada ? 'Listo: la app se está instalando en este dispositivo.' : '');
  }
}
