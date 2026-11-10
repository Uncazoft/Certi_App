import { dividir, letra, nombreDeGrupo, repartirEvaluadores, leerCsv, OpcionesDividir } from './dividir';

const nums = (n: number) => Array.from({ length: n }, (_, i) => `c${String(i).padStart(3, '0')}`);
const op = (o: Partial<OpcionesDividir>): OpcionesDividir =>
  ({ modo: 'miembros', valor: 25, evitarPequeno: true, orden: 'alfabetico', semilla: 1, ...o });
const tamanos = (g: unknown[][]) => g.map(x => x.length);

describe('dividir (regla de Moodle autogroup)', () => {
  it('62 en grupos de 25 evitando el pequeño da 31 y 31', () => {
    expect(tamanos(dividir(nums(62), x => x, op({})))).toEqual([31, 31]);
  });
  it('62 en grupos de 25 sin evitarlo da 25, 25 y 12', () => {
    expect(tamanos(dividir(nums(62), x => x, op({ evitarPequeno: false })))).toEqual([25, 25, 12]);
  });
  it('10 en 3 grupos da 4, 3 y 3', () => {
    expect(tamanos(dividir(nums(10), x => x, op({ modo: 'grupos', valor: 3 })))).toEqual([4, 3, 3]);
  });
  it('menos candidatos que el tamaño no se queda en cero grupos', () => {
    expect(tamanos(dividir(nums(5), x => x, op({})))).toEqual([5]);
  });
  it('misma semilla, mismo resultado; otra semilla, otro orden', () => {
    const a = dividir(nums(30), x => x, op({ orden: 'aleatorio', semilla: 42, valor: 10 }));
    const b = dividir(nums(30), x => x, op({ orden: 'aleatorio', semilla: 42, valor: 10 }));
    const c = dividir(nums(30), x => x, op({ orden: 'aleatorio', semilla: 7, valor: 10 }));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.flat().sort()).toEqual(nums(30));
  });
});

describe('nombres y evaluadores', () => {
  it('@ da letras y # números', () => {
    expect([0, 25, 26, 27].map(letra)).toEqual(['A', 'Z', 'AA', 'AB']);
    expect(nombreDeGrupo('EC0217-#', 1)).toBe('EC0217-2');
    expect(nombreDeGrupo('Grupo @', 2)).toBe('Grupo C');
    expect(nombreDeGrupo('Sabatino', 0)).toBe('Sabatino 1');
  });
  it('reparte al de menos carga, sumando lo asignado', () => {
    expect(repartirEvaluadores([10, 10, 5], [{ id: 'a', activos: 0 }, { id: 'b', activos: 4 }])).toEqual(['a', 'b', 'a']);
  });
});

describe('leerCsv', () => {
  it('lee coma o punto y coma, comillas y BOM', () => {
    expect(leerCsv('﻿grupo,correo\r\n"Grupo, A",a@x.mx\n\nB,"b""@x.mx"')).toEqual([['grupo', 'correo'], ['Grupo, A', 'a@x.mx'], ['B', 'b"@x.mx']]);
    expect(leerCsv('grupo;correo\nA;a@x.mx')).toEqual([['grupo', 'correo'], ['A', 'a@x.mx']]);
  });
});
