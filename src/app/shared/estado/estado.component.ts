import { Component, input, output } from '@angular/core';

/**
 * Estado común de una vista: cargando, vacía o con error. Un listado que no pudo
 * cargarse no debe verse como "no hay datos", así que el error trae su motivo y
 * un botón para reintentar.
 */
@Component({
  selector: 'app-estado',
  standalone: true,
  template: `
    @switch (tipo()) {
      @case ('cargando') {
        <div class="ui-state" role="status" aria-live="polite">
          <span class="sr-only">{{ titulo() || 'Cargando…' }}</span>
          <div class="ui-skeleton" aria-hidden="true"><span></span><span></span><span></span></div>
        </div>
      }
      @case ('error') {
        <div class="ui-state ui-state--error" role="alert">
          <p class="ui-state-title">{{ titulo() || 'No se pudo cargar la información' }}</p>
          @if (mensaje()) { <p class="ui-state-text">{{ mensaje() }}</p> }
          <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" (click)="reintentar.emit()">Reintentar</button>
        </div>
      }
      @default {
        <div class="ui-state">
          @if (titulo()) { <p class="ui-state-title">{{ titulo() }}</p> }
          @if (mensaje()) { <p class="ui-state-text">{{ mensaje() }}</p> }
          <ng-content />
        </div>
      }
    }
  `,
})
export class EstadoComponent {
  tipo = input<'cargando' | 'vacio' | 'error'>('vacio');
  titulo = input('');
  mensaje = input('');
  reintentar = output<void>();
}
