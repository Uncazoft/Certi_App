import { Component, HostListener, input, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Estandar } from '../../core/services/estandares.service';

/** "Más información del curso": la ficha pública del estándar antes de registrarse. */
@Component({
  selector: 'app-estandar-info-modal',
  standalone: true,
  imports: [DatePipe],
  styleUrls: ['./estandar-signup-modal.component.css', './estandar-info-modal.component.css'],
  template: `
<div class="esm-backdrop" (click)="close()">
  <div class="esm-modal esi-modal" role="dialog" aria-modal="true" aria-labelledby="esi-title" (click)="$event.stopPropagation()">
    <button type="button" class="esm-close" (click)="close()" aria-label="Cerrar">✕</button>
    <span class="esm-code">{{ e().codigo }}</span>
    <h3 id="esi-title" class="esm-title">{{ e().nombre }}</h3>
    <dl class="esi-datos">
      @if (e().categoria) { <div><dt>Categoría</dt><dd>{{ e().categoria }}</dd></div> }
      @if (e().nivel) { <div><dt>Nivel</dt><dd>{{ e().nivel }}</dd></div> }
      @if (e().fecha_dof) { <div><dt>Publicado en el DOF</dt><dd>{{ e().fecha_dof | date:'dd/MM/yyyy' }}</dd></div> }
    </dl>
    @if (e().proposito) {
    <div class="esi-bloque"><h4>Propósito</h4><p class="esm-text">{{ e().proposito }}</p></div>
    }
    @if (e().elementos?.length) {
    <div class="esi-bloque">
      <h4>Lo que se evalúa</h4>
      <ol class="esi-elementos">
        @for (el of e().elementos!; track el.numero) { <li>{{ el.nombre }}</li> }
      </ol>
    </div>
    }
    @if (!e().proposito && !e().elementos?.length) {
    <p class="esm-text">Pronto publicaremos la ficha completa de este estándar. Si tienes dudas, solicita una cotización.</p>
    }
    @if (e().url_estandar) {
    <a class="esi-pdf" [href]="e().url_estandar" target="_blank" rel="noopener">Ver el estándar oficial (PDF) ↗</a>
    }
    <div class="esm-actions">
      <button type="button" class="esm-primary" (click)="registrar.emit()">Registrarme en esta certificación</button>
    </div>
  </div>
</div>`,
})
export class EstandarInfoModalComponent {
  e = input.required<Estandar>({ alias: 'estandar' });
  closed = output<void>();
  registrar = output<void>();

  @HostListener('document:keydown.escape')
  close() { this.closed.emit(); }
}
