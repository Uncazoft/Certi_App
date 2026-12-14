import { Component, input, signal } from '@angular/core';
import { MiCertificacionComponent } from './mi-certificacion.component';
import { MisFichasComponent } from '../mis-fichas/mis-fichas.component';
import { MisDocumentosComponent } from '../mis-documentos/mis-documentos.component';
import { AvisoDocumentosComponent } from '../../shared/aviso-documentos/aviso-documentos.component';

type Seccion = 'expedientes' | 'ficha' | 'documentos';

/**
 * "Mi certificación" del evaluador: el mismo flujo que un candidato (ficha,
 * grupo, etapas y documentos). Mientras está aquí, el panel lo atiende como
 * candidato (ModoCandidatoService); nunca puede ser su propio evaluador.
 */
@Component({
  selector: 'app-certificacion-evaluador',
  standalone: true,
  imports: [MiCertificacionComponent, MisFichasComponent, MisDocumentosComponent, AvisoDocumentosComponent],
  template: `
    <p class="ce-nota">Aquí te certificas como candidato en otro estándar. Tu evaluador será otra persona.</p>
    <div class="ce-tabs" role="tablist" aria-label="Mi certificación">
      @for (t of pestanas; track t.id) {
        <button type="button" role="tab" class="ce-tab" [class.activa]="seccion() === t.id"
          [attr.aria-selected]="seccion() === t.id" (click)="seccion.set(t.id)">{{ t.nombre }}</button>
      }
    </div>
    @switch (seccion()) {
      @case ('expedientes') {
        <app-aviso-documentos (subir)="seccion.set('documentos')" />
        <app-mi-certificacion />
      }
      @case ('ficha') { <app-mis-fichas [initialEstandarId]="estandarInicial()" (fichaGuardada)="seccion.set('expedientes')" (irDocumentos)="seccion.set('documentos')" /> }
      @case ('documentos') { <app-mis-documentos /> }
    }
  `,
  styles: [`
    .ce-nota { margin: 0 0 .75rem; font-size: var(--fs-body-sm); color: var(--slate-500); }
    .ce-tabs { display: flex; gap: .4rem; flex-wrap: wrap; margin-bottom: var(--space-5, 1.25rem); }
    .ce-tab { padding: .55rem 1rem; border-radius: var(--radius-pill, 999px); border: 1px solid var(--slate-200, #e2e8f0);
      background: #fff; color: var(--slate-700, #334155); font: inherit; font-weight: 600; cursor: pointer; }
    .ce-tab.activa { background: var(--navy-900, #0d2137); border-color: var(--navy-900, #0d2137); color: #fff; }
    .ce-tab:focus-visible { outline: 2px solid var(--color-focus, #2563eb); outline-offset: 2px; }
  `],
})
export class CertificacionEvaluadorComponent {
  /** Estándar elegido en el catálogo público antes de entrar. */
  estandarInicial = input<string | null>(null);
  readonly seccion = signal<Seccion>('expedientes');
  readonly pestanas: { id: Seccion; nombre: string }[] = [
    { id: 'expedientes', nombre: 'Mis expedientes' },
    { id: 'ficha', nombre: 'Ficha de registro' },
    { id: 'documentos', nombre: 'Mis documentos' },
  ];
}
