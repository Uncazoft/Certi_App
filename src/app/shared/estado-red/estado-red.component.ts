import { Component, DestroyRef, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { ConectividadService } from '../../core/services/conectividad.service';

/**
 * Aviso de conexión, discreto y siempre en el mismo lugar (arriba): sin
 * internet, servidor sin responder, base de datos sin responder o conexión
 * recuperada. No bloquea la pantalla ni borra lo que el usuario está capturando.
 */
@Component({
  selector: 'app-estado-red',
  standalone: true,
  template: `
    @if (red.estado() !== 'conectado') {
    <div class="er" [attr.data-estado]="red.estado()" role="status" aria-live="polite">
      <span class="er-punto" aria-hidden="true"></span>
      <span class="er-texto">
        @switch (red.estado()) {
          @case ('sin_internet') { <strong>Sin conexión a internet.</strong> Lo que estás capturando se queda en pantalla; guárdalo cuando vuelva la señal. }
          @case ('servidor_no_disponible') { <strong>No logramos comunicarnos con el servidor.</strong> }
          @case ('servicio_interno') { <strong>El servidor responde, pero la base de datos no.</strong> }
          @case ('reconectado') { <strong>Conexión restablecida.</strong> }
        }
        @if (segundos() !== null) { <span class="er-cuenta">Reintentando en {{ segundos() }} s.</span> }
      </span>
      @if (red.estado() === 'servidor_no_disponible' || red.estado() === 'servicio_interno') {
        <button type="button" class="er-btn" (click)="red.reintentarAhora()">Reintentar ahora</button>
      }
    </div>
    } @else if (red.lecturaFallida()) {
    <!-- La conexión está bien, pero una consulta de esta pantalla falló: puede verse vacía sin estarlo. -->
    <div class="er" data-estado="lectura" role="alert">
      <span class="er-punto" aria-hidden="true"></span>
      <span class="er-texto"><strong>No se pudo cargar parte de la información.</strong> Lo que ves podría estar incompleto.</span>
      <button type="button" class="er-btn" (click)="recargar()">Reintentar</button>
      <button type="button" class="er-cerrar" aria-label="Cerrar aviso" (click)="red.descartarLecturaFallida()">✕</button>
    </div>
    }
  `,
  styles: [`
    .er { position: fixed; z-index: 2100; top: calc(8px + env(safe-area-inset-top)); left: 50%; transform: translateX(-50%);
      width: min(640px, calc(100vw - 24px)); display: flex; align-items: center; gap: 0.6rem; padding: 0.55rem 0.75rem 0.55rem 0.9rem;
      border-radius: 12px; background: #1e293b; color: #f8fafc; font-size: 0.85rem; line-height: 1.35;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.25); }
    .er-punto { width: 10px; height: 10px; flex-shrink: 0; border-radius: 50%; background: #f59e0b; }
    .er[data-estado="sin_internet"] .er-punto { background: #94a3b8; }
    .er[data-estado="servicio_interno"] .er-punto { background: #f97316; }
    .er[data-estado="reconectado"] { background: #065f46; }
    .er[data-estado="reconectado"] .er-punto { background: #34d399; }
    .er-texto { flex: 1; min-width: 0; }
    .er-cuenta { margin-left: 0.3rem; opacity: 0.8; white-space: nowrap; }
    .er-btn { flex-shrink: 0; min-height: 36px; padding: 0 0.75rem; border: 1px solid rgba(255,255,255,0.35); border-radius: 8px;
      background: transparent; color: inherit; font: inherit; font-weight: 700; cursor: pointer; }
    .er-btn:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; }
    .er[data-estado="lectura"] { background: #7c2d12; }
    .er[data-estado="lectura"] .er-punto { background: #fdba74; }
    .er-cerrar { flex-shrink: 0; width: 32px; height: 32px; border: none; border-radius: 8px; background: transparent; color: inherit; font-size: 0.9rem; cursor: pointer; opacity: 0.8; }
    .er-cerrar:hover { opacity: 1; background: rgba(255,255,255,0.12); }
  `],
})
export class EstadoRedComponent {
  protected readonly red = inject(ConectividadService);
  private readonly router = inject(Router);

  /** Vuelve a pedir la información de la pantalla (la URL conserva expediente, etapa y grupo). */
  protected recargar() { location.reload(); }
  private readonly ahora = signal(Date.now());
  /** Segundos que faltan para la próxima comprobación automática. */
  protected readonly segundos = computed(() => {
    const t = this.red.proximoIntento();
    return t === null ? null : Math.max(0, Math.ceil((t - this.ahora()) / 1000));
  });

  constructor() {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    // Al cambiar de pantalla el aviso ya no aplica.
    const nav = this.router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => this.red.descartarLecturaFallida());
    inject(DestroyRef).onDestroy(() => nav.unsubscribe());
    const reloj = setInterval(() => this.ahora.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(reloj));
  }
}
