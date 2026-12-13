import { Component, model } from '@angular/core';
import { CentroControlComponent } from '../centro-control/centro-control.component';
import { ConfiguracionComponent } from '../configuracion/configuracion.component';
import { AuditoriaComponent } from '../auditoria/auditoria.component';
import { SubSistema } from '../menu-super';

/** "Sistema" del Super Admin: estado del servidor, configuración global y auditoría en un solo lugar. */
@Component({
  selector: 'app-sistema',
  standalone: true,
  imports: [CentroControlComponent, ConfiguracionComponent, AuditoriaComponent],
  template: `
    <div class="si-tabs" role="tablist" aria-label="Secciones del sistema">
      @for (t of pestanas; track t.id) {
        <button type="button" role="tab" class="si-tab" [class.activa]="sub() === t.id"
          [attr.aria-selected]="sub() === t.id" (click)="sub.set(t.id)">{{ t.nombre }}</button>
      }
    </div>
    @switch (sub()) {
      @case ('estado') { <app-centro-control /> }
      @case ('configuracion') { <app-configuracion /> }
      @case ('auditoria') { <app-auditoria /> }
    }
  `,
  styles: [`
    .si-tabs { display: flex; gap: .4rem; flex-wrap: wrap; margin-bottom: var(--space-5, 1.25rem); }
    .si-tab { padding: .55rem 1rem; border-radius: var(--radius-pill, 999px); border: 1px solid var(--slate-200, #e2e8f0);
      background: var(--color-surface, #fff); color: var(--color-text-secondary, #475569); font: inherit; font-weight: 600; cursor: pointer; }
    .si-tab.activa { background: var(--navy-900, #0d2137); border-color: var(--navy-900, #0d2137); color: #fff; }
    .si-tab:focus-visible { outline: 2px solid var(--color-focus, #2563eb); outline-offset: 2px; }
  `],
})
export class SistemaComponent {
  readonly sub = model<SubSistema>('estado');
  readonly pestanas: { id: SubSistema; nombre: string }[] = [
    { id: 'estado', nombre: 'Estado' },
    { id: 'configuracion', nombre: 'Configuración' },
    { id: 'auditoria', nombre: 'Auditoría' },
  ];
}
