import { Component, computed, input, output, signal } from '@angular/core';
import { AvanceGrupo, AvanceCandidato } from '../../core/services/certification-process.service';
import { detalleAvance, estadoEtapaDe, etapaCompletaDe } from '../../core/utils/grupo-avance';

type Filtro = 'todos' | 'accion' | 'faltan' | 'listos';

/**
 * En la vista del grupo, debajo de cada etapa: quién ya la hizo, a quién le
 * falta y a quién hay que calificar. "Calificar →" abre el expediente del
 * candidato en esa misma etapa.
 */
@Component({
  selector: 'app-grupo-avance-tabla',
  standalone: true,
  template: `
    <section class="ga-wrap" aria-label="Avance de los candidatos del grupo">
      <header class="ga-head">
        <div>
          <h4>Candidatos del grupo</h4>
          <p>{{ completados() }} de {{ total() }} completaron esta etapa
            @if (acciones()) { · <strong>{{ acciones() }} esperan tu acción</strong> }</p>
        </div>
        <div class="ga-filtros" role="group" aria-label="Filtrar candidatos">
          @for (f of filtros; track f.id) {
          <button type="button" [class.on]="filtro() === f.id" (click)="filtro.set(f.id)">
            {{ f.etiqueta }}@if (f.id === 'accion' && acciones()) { <span class="ga-n">{{ acciones() }}</span> }
          </button>
          }
        </div>
      </header>
      @for (x of filas(); track x.c.process_id) {
      <div class="ga-fila" [attr.data-tono]="x.d.tono">
        <span class="ga-avatar" aria-hidden="true">{{ (x.c.nombre.charAt(0) || 'C').toUpperCase() }}</span>
        <div class="ga-persona"><strong>{{ x.c.nombre }}</strong><span>{{ x.c.email ?? x.c.folio }}</span></div>
        <div class="ga-detalle">
          <span class="ga-chip" [attr.data-estado]="x.c.etapas[stageCode()] ?? 'pending'">{{ estado(x.c) }}</span>
          <span>{{ x.d.texto }}</span>
        </div>
        <button type="button" class="ui-btn ui-btn--sm" [class.ui-btn--primary]="x.d.tono === 'accion'" [class.ui-btn--secondary]="x.d.tono !== 'accion'"
          (click)="abrir.emit(x.c.process_id)">{{ x.d.boton }} →</button>
      </div>
      } @empty {
      <p class="ga-vacio">{{ total() ? 'Ningún candidato en este filtro.' : 'Este grupo todavía no tiene candidatos.' }}</p>
      }
    </section>
  `,
  styles: [`
    .ga-wrap { margin-top: 1.5rem; border-top: 1px solid #e2e8f0; padding-top: 1.1rem; }
    .ga-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.6rem; }
    .ga-head h4 { margin: 0; font-size: var(--fs-h4); font-weight: 800; color: #0f172a; }
    .ga-head p { margin: var(--space-1) 0 0; font-size: var(--fs-label); color: #64748b; }
    .ga-head strong { color: #b45309; }
    .ga-filtros { display: inline-flex; flex-wrap: wrap; gap: var(--space-2); }
    .ga-filtros button { font: inherit; font-size: var(--fs-label); font-weight: 700; border: 1px solid #e2e8f0; background: #fff; color: #475569; border-radius: 999px; min-height: 32px; padding: 0 var(--space-3); cursor: pointer; display: inline-flex; align-items: center; gap: 0.3rem; }
    .ga-filtros button.on { background: #0d2137; border-color: #0d2137; color: #fff; }
    .ga-n { background: #b45309; color: #fff; border-radius: 999px; font-size: var(--fs-caption); padding: 0 var(--space-2); }
    .ga-fila { display: grid; grid-template-columns: 34px minmax(150px, 1fr) minmax(200px, 1.6fr) auto; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-2); border-bottom: 1px solid #f1f5f9; border-left: 3px solid transparent; }
    .ga-fila:last-of-type { border-bottom: none; }
    .ga-fila[data-tono="ok"] { border-left-color: #10b981; }
    .ga-fila[data-tono="accion"] { border-left-color: #f59e0b; background: #fffbeb; }
    .ga-fila[data-tono="espera"] { border-left-color: #cbd5e1; }
    .ga-avatar { width: 32px; height: 32px; border-radius: 50%; background: #0d2137; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 0.78rem; font-weight: 800; }
    .ga-persona { display: flex; flex-direction: column; min-width: 0; }
    .ga-persona strong { font-size: var(--fs-body); color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ga-persona span { font-size: var(--fs-caption); color: #64748b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ga-detalle { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; font-size: var(--fs-body-sm); color: #334155; min-width: 0; }
    .ga-chip { font-size: var(--fs-caption); font-weight: 800; text-transform: uppercase; letter-spacing: 0.03em; padding: 0.2rem 0.55rem; border-radius: 999px; background: #f1f5f9; color: #64748b; white-space: nowrap; }
    .ga-chip[data-estado="completed"], .ga-chip[data-estado="skipped"] { background: #ecfdf5; color: #047857; }
    .ga-chip[data-estado="in_progress"] { background: #fffbeb; color: #b45309; }
    .ga-vacio { margin: 0; padding: 1.25rem; text-align: center; color: #64748b; font-size: 0.85rem; }
    @media (max-width: 760px) {
      /* Nombre y "Ver" en la misma fila; el detalle debajo, a todo el ancho. */
      .ga-fila { grid-template-columns: 34px 1fr auto; row-gap: var(--space-2); }
      .ga-detalle { grid-column: 2 / -1; grid-row: 2; }
    }
  `],
})
export class GrupoAvanceTablaComponent {
  data = input<AvanceGrupo | null>(null);
  stageCode = input.required<string>();
  abrir = output<string>();

  filtro = signal<Filtro>('todos');
  readonly filtros: { id: Filtro; etiqueta: string }[] = [
    { id: 'todos', etiqueta: 'Todos' },
    { id: 'accion', etiqueta: 'Requieren tu acción' },
    { id: 'faltan', etiqueta: 'Les falta' },
    { id: 'listos', etiqueta: 'Completaron' },
  ];

  private todas = computed(() => {
    const code = this.stageCode();
    const req = this.data()?.productos_requeridos ?? 0;
    return (this.data()?.candidatos ?? []).map(c => ({ c, d: detalleAvance(c, code, req), completa: etapaCompletaDe(c, code) }));
  });
  total = computed(() => this.todas().length);
  completados = computed(() => this.todas().filter(x => x.completa).length);
  acciones = computed(() => this.todas().filter(x => x.d.tono === 'accion').length);
  filas = computed(() => this.todas().filter(x => {
    const f = this.filtro();
    if (f === 'accion') return x.d.tono === 'accion';
    if (f === 'faltan') return !x.completa;
    if (f === 'listos') return x.completa;
    return true;
  }));

  estado(c: AvanceCandidato): string { return estadoEtapaDe(c, this.stageCode()); }
}
