import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';

/**
 * Expediente a pantalla completa (/expediente/:id), sin el menú del panel. Se
 * abre desde el botón "Abrir en ventana nueva" del expediente; el backend
 * decide, como siempre, si el usuario puede verlo.
 */
@Component({
  selector: 'app-expediente-page',
  standalone: true,
  imports: [RouterLink, ProcessWorkspaceComponent],
  template: `
    <header class="xp-bar">
      <a routerLink="/dashboard" class="xp-logo" aria-label="CertiApp, ir al panel">
        <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <rect width="28" height="28" rx="6" fill="#2dd4bf" />
          <path d="M8 14C8 10.686 10.686 8 14 8C16.21 8 18.148 9.183 19.196 10.95" stroke="white" stroke-width="2.5" stroke-linecap="round" />
          <path d="M20 14C20 17.314 17.314 20 14 20C11.79 20 9.852 18.817 8.804 17.05" stroke="white" stroke-width="2.5" stroke-linecap="round" />
          <circle cx="14" cy="14" r="2.5" fill="white" />
        </svg>
        <span>CertiApp</span>
      </a>
      <span class="xp-sep" aria-hidden="true">/</span>
      <span class="xp-where">Expediente</span>
      <a routerLink="/dashboard" class="xp-panel">Ir al panel</a>
    </header>
    <main class="xp-main">
      @if (processId(); as id) {
        <app-process-workspace [processId]="id" [enVentana]="true" (closed)="cerrar()"></app-process-workspace>
      }
    </main>
  `,
  styles: `
    :host { display: block; min-height: 100vh; background: var(--color-bg); }
    .xp-bar {
      position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: var(--space-3);
      height: 52px; padding: 0 var(--space-6); background: var(--navy-950); color: #fff;
    }
    .xp-logo { display: inline-flex; align-items: center; gap: 0.5rem; color: #fff; text-decoration: none; font-weight: 800; font-size: var(--fs-body); }
    .xp-sep { color: rgba(255, 255, 255, 0.35); }
    .xp-where { font-size: var(--fs-body-sm); font-weight: 600; color: rgba(255, 255, 255, 0.85); }
    .xp-panel { margin-left: auto; font-size: var(--fs-body-sm); font-weight: 700; color: var(--teal-300); text-decoration: none; }
    .xp-panel:hover { text-decoration: underline; }
    .xp-main { padding: var(--space-6) var(--space-6) var(--space-10); }
    @media (max-width: 640px) { .xp-bar, .xp-main { padding-left: var(--space-4); padding-right: var(--space-4); } }
  `,
})
export class ExpedientePageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.paramMap.pipe(map(p => p.get('id'))), { initialValue: null });
  readonly processId = computed(() => this.params());

  /** Si se abrió como pestaña nueva, la cierra; si no, vuelve al panel. */
  cerrar() {
    if (window.opener) window.close();
    else this.router.navigate(['/dashboard']);
  }
}
