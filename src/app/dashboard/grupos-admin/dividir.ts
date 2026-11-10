/**
 * Dividir candidatos en grupos, adaptado de Moodle (group/autogroup.php):
 * por número de grupos o por integrantes por grupo, evitando un último grupo
 * pequeño (regla del 70 %) y con orden alfabético o aleatorio con semilla,
 * para que la vista previa sea igual al resultado. Funciones puras.
 */

/** Mismo umbral que AUTOGROUP_MIN_RATIO de Moodle. */
export const MIN_RATIO = 0.7;

export interface OpcionesDividir {
  modo: 'grupos' | 'miembros';
  /** Número de grupos o integrantes por grupo, según el modo. */
  valor: number;
  evitarPequeno: boolean;
  orden: 'alfabetico' | 'aleatorio';
  semilla: number;
}

/** Generador pseudoaleatorio con semilla (mulberry32): misma semilla, misma secuencia. */
export function aleatorio(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 0 → A, 25 → Z, 26 → AA… */
export function letra(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Patrón de nombre: '#' → 1, 2, 3…; '@' → A, B, C…; sin ninguno se agrega el número al final. */
export function nombreDeGrupo(patron: string, i: number): string {
  const p = patron.trim() || 'Grupo #';
  if (p.includes('#')) return p.replace(/#/g, String(i + 1));
  if (p.includes('@')) return p.replace(/@/g, letra(i));
  return `${p} ${i + 1}`;
}

/** Reparte `items` en grupos. Devuelve los grupos en orden, sin grupos vacíos. */
export function dividir<T>(items: T[], nombre: (t: T) => string, op: OpcionesDividir): T[][] {
  const total = items.length;
  const valor = Math.max(1, Math.floor(op.valor));
  if (!total) return [];

  const lista = [...items];
  if (op.orden === 'aleatorio') {
    const r = aleatorio(op.semilla);
    for (let i = lista.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [lista[i], lista[j]] = [lista[j], lista[i]];
    }
  } else {
    lista.sort((a, b) => nombre(a).localeCompare(nombre(b), 'es', { sensitivity: 'base' }));
  }

  let numGrupos: number;
  let porGrupo: number;
  if (op.modo === 'grupos') {
    numGrupos = Math.min(valor, total);
    porGrupo = Math.floor(total / numGrupos);
  } else {
    numGrupos = Math.ceil(total / valor);
    porGrupo = valor;
    // El último grupo quedaría muy chico: un grupo menos y se reparte.
    if (op.evitarPequeno && total % valor !== 0 && numGrupos > 1 && porGrupo * numGrupos - total > porGrupo * (1 - MIN_RATIO)) {
      numGrupos--;
      porGrupo = Math.floor(total / numGrupos);
    }
  }

  const grupos: T[][] = Array.from({ length: numGrupos }, () => []);
  let k = 0;
  for (const g of grupos) for (let j = 0; j < porGrupo && k < total; j++) g.push(lista[k++]);
  for (let i = 0; k < total; i = (i + 1) % numGrupos) grupos[i].push(lista[k++]);
  return grupos.filter(g => g.length);
}

/** A cada grupo, el evaluador con menos carga (expedientes que ya lleva + los que se le van asignando). */
export function repartirEvaluadores(tamanos: number[], evaluadores: { id: string; activos: number }[]): string[] {
  if (!evaluadores.length) return tamanos.map(() => '');
  const carga = new Map(evaluadores.map(e => [e.id, e.activos]));
  return tamanos.map(n => {
    const [id] = [...carga].sort((a, b) => a[1] - b[1])[0];
    carga.set(id, carga.get(id)! + n);
    return id;
  });
}

/** CSV sencillo: separador ',' o ';' (el que tenga el encabezado), comillas dobles y "" escapadas. */
export function leerCsv(texto: string): string[][] {
  const limpio = texto.replace(/^﻿/, '');
  const primera = limpio.split(/\r?\n/, 1)[0] ?? '';
  const sep = (primera.match(/;/g)?.length ?? 0) > (primera.match(/,/g)?.length ?? 0) ? ';' : ',';
  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = '';
  let comillas = false;
  for (let i = 0; i < limpio.length; i++) {
    const c = limpio[i];
    if (comillas) {
      if (c === '"' && limpio[i + 1] === '"') { celda += '"'; i++; }
      else if (c === '"') comillas = false;
      else celda += c;
    } else if (c === '"') comillas = true;
    else if (c === sep) { fila.push(celda.trim()); celda = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && limpio[i + 1] === '\n') i++;
      fila.push(celda.trim()); celda = '';
      if (fila.some(x => x)) filas.push(fila);
      fila = [];
    } else celda += c;
  }
  fila.push(celda.trim());
  if (fila.some(x => x)) filas.push(fila);
  return filas;
}
