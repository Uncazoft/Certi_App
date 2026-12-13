import { signal } from '@angular/core';
import { numerosPagina, paginar } from './paginador.component';

describe('paginador', () => {
  it('muestra primera, última y vecinas con huecos', () => {
    expect(numerosPagina(1, 1)).toEqual([1]);
    expect(numerosPagina(1, 5)).toEqual([1, 2, 0, 5]);
    expect(numerosPagina(5, 9)).toEqual([1, 0, 4, 5, 6, 0, 9]);
    expect(numerosPagina(3, 4)).toEqual([1, 2, 3, 4]);
  });

  it('corta la lista y vuelve a la página 1 cuando cambia el total', () => {
    const lista = signal(Array.from({ length: 45 }, (_, i) => i));
    const p = paginar(() => lista(), 20);
    expect(p.visibles()).toEqual(lista().slice(0, 20));
    p.pagina.set(3);
    expect(p.visibles()).toEqual([40, 41, 42, 43, 44]);
    lista.set(lista().slice(0, 10)); // búsqueda
    expect(p.pagina()).toBe(1);
    expect(p.visibles().length).toBe(10);
  });
});
