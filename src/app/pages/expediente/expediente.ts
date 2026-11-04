import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';

/**
 * Expediente a pantalla completa (/expediente/:id), sin el menú del panel, como
 * un reproductor de curso: la barra superior es la del propio expediente. Se
 * abre desde "Abrir en ventana nueva"; el backend decide, como siempre, si el
 * usuario puede verlo.
 */
@Component({
  selector: 'app-expediente-page',
  standalone: true,
  imports: [ProcessWorkspaceComponent],
  template: `
    @if (processId(); as id) {
      <app-process-workspace [processId]="id" [enVentana]="true" (closed)="cerrar()"></app-process-workspace>
    }
  `,
  styles: `:host { display: block; min-height: 100vh; background: var(--color-bg); }`,
})
export class ExpedientePageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.paramMap.pipe(map(p => p.get('id'))), { initialValue: null });
  readonly processId = computed(() => this.params());

  /**
   * Cierra la pestaña que abrió "Abrir en ventana nueva". Si el navegador no
   * lo permite (p. ej. la URL se abrió a mano), vuelve al panel.
   */
  cerrar() {
    window.close();
    setTimeout(() => this.router.navigate(['/dashboard']), 150);
  }
}
