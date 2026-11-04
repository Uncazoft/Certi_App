import { Component, DestroyRef, PLATFORM_ID, WritableSignal, effect, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router } from '@angular/router';
import { CargaService } from '../../core/services/carga.service';

/** Retrasos: lo que responde rápido nunca muestra nada, así no parpadea. */
const MS_BARRA = 250;
const MS_BLOQUEO = 600;
const MS_LENTO = 8000;

/**
 * Indicador global de espera, ligero a propósito:
 * - barra fina arriba mientras hay consultas o cambios de página;
 * - al guardar o subir, una píldora "Procesando…" y clics bloqueados (evita
 *   envíos dobles) sin oscurecer la pantalla;
 * - si el servidor tarda mucho (p. ej. está arrancando), lo dice.
 */
@Component({
  selector: 'app-carga-global',
  standalone: true,
  template: `
    @if (barra()) {
      <div class="cg-bar" role="progressbar" aria-label="Cargando"><span></span></div>
    }
    @if (bloqueo()) {
      <div class="cg-shield" aria-hidden="true"></div>
    }
    <div class="cg-pill-slot" aria-live="polite">
      @if (bloqueo() || lento()) {
        <div class="cg-pill" role="status">
          <span class="cg-spin" aria-hidden="true"></span>
          {{ lento() ? 'El servidor está tardando en responder; puede estar iniciando. Espera un momento…'
             : (carga.subiendo() ? 'Subiendo archivo…' : 'Procesando…') }}
        </div>
      }
    </div>
  `,
  styleUrl: './carga-global.component.css',
})
export class CargaGlobalComponent {
  protected readonly carga = inject(CargaService);
  protected readonly barra = signal(false);
  protected readonly bloqueo = signal(false);
  protected readonly lento = signal(false);

  constructor() {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;

    // Los cambios de página (módulos que se cargan bajo demanda) también cuentan.
    const router = inject(Router);
    let navegando = false;
    const sub = router.events.subscribe(e => {
      if (e instanceof NavigationStart && !navegando) { navegando = true; this.carga.empezarNavegacion(); }
      if ((e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError) && navegando) {
        navegando = false; this.carga.terminarNavegacion();
      }
    });
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());

    this.conRetraso(() => this.carga.activo(), MS_BARRA, this.barra);
    this.conRetraso(() => this.carga.activo(), MS_LENTO, this.lento);
    this.conRetraso(() => this.carga.escribiendo(), MS_BLOQUEO, this.bloqueo);
  }

  /** Enciende `destino` si `condicion` sigue cierta después de `ms`; la apaga en cuanto deja de serlo. */
  private conRetraso(condicion: () => boolean, ms: number, destino: WritableSignal<boolean>) {
    let t: ReturnType<typeof setTimeout> | null = null;
    effect(() => {
      if (condicion()) {
        t ??= setTimeout(() => destino.set(true), ms);
      } else {
        if (t) { clearTimeout(t); t = null; }
        destino.set(false);
      }
    });
  }
}
