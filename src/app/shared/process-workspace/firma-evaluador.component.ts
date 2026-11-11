import { Component, OnInit, inject, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FirmaGuardadaService } from '../../core/services/evaluacion-presencial.service';
import { SignaturePadComponent } from '../signature-pad/signature-pad.component';

/**
 * Primer punto de la vista del grupo: el evaluador registra su firma UNA vez
 * y se usa sola en todos los recuadros de "Firma del evaluador" (diagnóstico,
 * plan, juicio…) de todos los candidatos, en lugar de dibujarla en cada uno.
 */
@Component({
  selector: 'app-firma-evaluador',
  standalone: true,
  imports: [SignaturePadComponent, DatePipe],
  template: `
    <section class="fe" [class.lista]="!!firma.firma() && !editando()" aria-labelledby="fe-titulo">
      <div class="fe-head">
        <span class="fe-num" aria-hidden="true">{{ firma.firma() && !editando() ? '✓' : '✍' }}</span>
        <div class="fe-txt">
          <h4 id="fe-titulo">Tu firma de evaluador</h4>
          @if (!firma.habilitada()) {
            <p>La firma registrada está desactivada. Pide al super administrador que encienda <strong>«Firma guardada del evaluador»</strong> en Configuración.</p>
          } @else if (firma.firma() && !editando()) {
            <p>Registrada{{ firma.guardadaAt() ? ' el ' + (firma.guardadaAt() | date:'dd/MM/yyyy') : '' }}. Se usa sola en el diagnóstico, el plan y el juicio de todos los candidatos.</p>
          } @else {
            <p>Fírmala una sola vez: se usará en todos los puntos que lleven tu firma, para todos los candidatos del grupo.</p>
          }
        </div>
        @if (firma.habilitada() && firma.firma() && !editando()) {
          <img class="fe-img" [src]="firma.firma()" alt="Tu firma registrada">
          <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" (click)="editando.set(true)">Cambiar firma</button>
        }
      </div>
      @if (firma.habilitada() && (!firma.firma() || editando())) {
        <div class="fe-pad">
          <app-signature-pad label="Tu firma" (changed)="nueva.set($event)" />
          <div class="fe-acciones">
            @if (editando()) { <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" (click)="editando.set(false)">Cancelar</button> }
            <button type="button" class="ui-btn ui-btn--primary ui-btn--sm" [disabled]="!nueva() || guardando()" (click)="guardar()">
              {{ guardando() ? 'Guardando…' : 'Guardar mi firma' }}
            </button>
          </div>
          @if (error()) { <p class="fe-error" role="alert">{{ error() }}</p> }
        </div>
      }
    </section>
  `,
  styles: [`
    .fe { border: 1px solid #fcd34d; background: #fffbeb; border-radius: 14px; padding: 0.9rem 1.1rem; }
    .fe.lista { border-color: #99f6e4; background: #f0fdfa; }
    .fe-head { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
    .fe-num { width: 30px; height: 30px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-weight: 800; background: #f59e0b; color: #fff; flex-shrink: 0; }
    .fe.lista .fe-num { background: #0d9488; }
    .fe-txt { flex: 1; min-width: 200px; }
    .fe-txt h4 { margin: 0; font-size: 0.9rem; font-weight: 800; color: #0f172a; }
    .fe-txt p { margin: 0.15rem 0 0; font-size: 0.8rem; color: #475569; }
    .fe-img { height: 44px; max-width: 160px; object-fit: contain; background: #fff; border: 1px solid #e2e8f0; border-radius: 6px; }
    .fe-pad { margin-top: 0.75rem; max-width: 520px; }
    .fe-acciones { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.5rem; }
    .fe-error { margin: 0.4rem 0 0; color: #b91c1c; font-size: 0.8rem; }
  `],
})
export class FirmaEvaluadorComponent implements OnInit {
  readonly firma = inject(FirmaGuardadaService);
  /** Se guardó la firma (la vista del grupo pasa a la primera etapa). */
  guardada = output<void>();
  nueva = signal<string | null>(null);
  editando = signal(false);
  guardando = signal(false);
  error = signal('');

  ngOnInit() { void this.firma.cargar(); }

  async guardar() {
    const f = this.nueva();
    if (!f) return;
    this.guardando.set(true);
    this.error.set('');
    try {
      await this.firma.guardar(f);
      this.editando.set(false);
      this.nueva.set(null);
      this.guardada.emit();
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo guardar la firma.');
    }
    this.guardando.set(false);
  }
}
