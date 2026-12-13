import { Component, computed, input, linkedSignal, model } from '@angular/core';

export const TAM_PAGINA = 20;

/**
 * Pagina una lista en el cliente. La página vuelve a 1 cuando cambia cuántos
 * elementos hay (al buscar o filtrar) y nunca se pasa de la última.
 */
export function paginar<T>(lista: () => T[], tamano = TAM_PAGINA) {
  const pagina = linkedSignal({ source: () => lista().length, computation: () => 1 });
  const visibles = computed(() => {
    const l = lista();
    const p = Math.min(pagina(), Math.max(1, Math.ceil(l.length / tamano)));
    return l.slice((p - 1) * tamano, p * tamano);
  });
  return { pagina, visibles, tamano };
}

/** Números a mostrar: primera, última y vecinas de la actual; 0 = "…". */
export function numerosPagina(actual: number, paginas: number): number[] {
  const set = [...new Set([1, paginas, actual - 1, actual, actual + 1])]
    .filter((n) => n >= 1 && n <= paginas).sort((a, b) => a - b);
  return set.flatMap((n, i) => (i && n - set[i - 1] > 1 ? [0, n] : [n]));
}

@Component({
  selector: 'app-paginador',
  standalone: true,
  template: `
@if (paginas() > 1) {
<nav class="ui-paginador" aria-label="Paginación">
  <span class="ui-paginador-info">{{ desde() }}–{{ hasta() }} de {{ total() }}</span>
  <div class="ui-paginador-botones">
    <button type="button" [disabled]="actual() === 1" (click)="pagina.set(actual() - 1)" aria-label="Página anterior">‹</button>
    @for (n of numeros(); track $index) {
      @if (n === 0) { <span aria-hidden="true">…</span> }
      @else {
        <button type="button" [class.on]="n === actual()" [attr.aria-current]="n === actual() ? 'page' : null"
          (click)="pagina.set(n)">{{ n }}</button>
      }
    }
    <button type="button" [disabled]="actual() === paginas()" (click)="pagina.set(actual() + 1)" aria-label="Página siguiente">›</button>
  </div>
</nav>
}`,
})
export class PaginadorComponent {
  total = input.required<number>();
  tamano = input(TAM_PAGINA);
  pagina = model(1);

  readonly paginas = computed(() => Math.max(1, Math.ceil(this.total() / this.tamano())));
  readonly actual = computed(() => Math.min(this.pagina(), this.paginas()));
  readonly desde = computed(() => (this.actual() - 1) * this.tamano() + 1);
  readonly hasta = computed(() => Math.min(this.actual() * this.tamano(), this.total()));
  readonly numeros = computed(() => numerosPagina(this.actual(), this.paginas()));
}
