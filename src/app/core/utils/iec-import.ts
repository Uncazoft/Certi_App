import { XlsxSheet } from './xlsx-reader';
import { InstrumentoTipo } from '../services/estandares.service';

/**
 * Convierte el Excel del Instrumento de Evaluación (como IEC_EC1610) en los
 * instrumentos del estándar. Solo se toman las columnas Código, Criterio,
 * Peso y Reactivo; el tipo de instrumento se deduce del criterio:
 *   D… desempeño, AHV… actitud/hábito/valor, R… situación emergente → Guía de observación
 *   P… producto → Lista de cotejo (un producto por criterio)
 *   C… conocimiento → Cuestionario
 * El número de elemento sale del sufijo "E1", "E2"… del criterio.
 */

export interface IecReactivoImport {
  codigo_reactivo: string;
  criterio: string;
  descripcion: string;
  peso: number;
  es_actitud_valor: boolean;
}

export interface IecInstrumentoImport {
  titulo: string;
  tipo: InstrumentoTipo;
  producto: string | null;
  elemento: number | null;
  reactivos: IecReactivoImport[];
}

export interface IecImportPreview {
  /** Hoja "Catálogos": retroalimentación para los criterios no cubiertos. */
  retroalimentacion: Record<string, string>;
  hoja: string;
  instrumentos: IecInstrumentoImport[];
  totalReactivos: number;
  /** Suma de pesos de los reactivos regulares (los AHV solo restan si no se cumplen). */
  puntajeMaximo: number;
  advertencias: string[];
}

const normalize = (s: string) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function parsePeso(raw: string): number | null {
  const n = Number(String(raw ?? '').replace(',', '.').replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) && String(raw ?? '').trim() !== '' ? n : null;
}

export function criterioDeCodigo(codigo: string): string {
  const i = codigo.lastIndexOf('-');
  return (i >= 0 ? codigo.slice(i + 1) : codigo).trim();
}

/** "P1E2" → { kind: 'P', elemento: 2 } */
function analizarCriterio(criterio: string): { kind: string; elemento: number | null } {
  const m = criterio.toUpperCase().match(/^(AHV|[A-Z])\d*E(\d+)$/);
  if (m) return { kind: m[1], elemento: Number(m[2]) };
  const k = criterio.toUpperCase().match(/^(AHV|[A-Z])/);
  return { kind: k?.[1] ?? 'D', elemento: null };
}

/** Busca la fila de encabezados con Código / Reactivo / Peso. */
function findHeader(sheet: XlsxSheet) {
  for (let r = 0; r < Math.min(sheet.rows.length, 40); r++) {
    const cells = (sheet.rows[r] ?? []).map(normalize);
    const codigo = cells.indexOf('codigo');
    const reactivo = cells.indexOf('reactivo');
    const peso = cells.indexOf('peso');
    if (codigo >= 0 && reactivo >= 0 && peso >= 0) {
      return { row: r, codigo, reactivo, peso, criterio: cells.indexOf('criterio') };
    }
  }
  return null;
}

/** Catálogo opcional Criterio → Descripción (hoja "Catálogos") para nombrar los productos. */
function readCatalog(sheets: XlsxSheet[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(sheet.rows.length, 10); r++) {
      const cells = (sheet.rows[r] ?? []).map(normalize);
      const c = cells.findIndex((v, i) => v === 'criterio' && cells[i + 1] === 'descripcion');
      if (c < 0) continue;
      for (const row of sheet.rows.slice(r + 1)) {
        const key = (row?.[c] ?? '').trim();
        const desc = (row?.[c + 1] ?? '').trim();
        if (key && desc && !map.has(key.toUpperCase())) map.set(key.toUpperCase(), desc);
      }
      return map;
    }
  }
  return map;
}

/** Catálogo opcional Criterio → Retroalimentación (hoja "Catálogos"), usado en la cédula. */
function readRetroalimentacion(sheets: XlsxSheet[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(sheet.rows.length, 10); r++) {
      const cells = (sheet.rows[r] ?? []).map(normalize);
      const c = cells.findIndex((v, i) => v === 'criterio' && cells[i + 1] === 'retroalimentacion');
      if (c < 0) continue;
      for (const row of sheet.rows.slice(r + 1)) {
        const key = (row?.[c] ?? '').trim();
        const texto = (row?.[c + 1] ?? '').trim();
        if (key && texto) map[key.toUpperCase()] = texto;
      }
      return map;
    }
  }
  return map;
}

export function buildIecPreview(sheets: XlsxSheet[]): IecImportPreview {
  let sheet: XlsxSheet | null = null;
  let header: ReturnType<typeof findHeader> = null;
  for (const s of sheets) {
    header = findHeader(s);
    if (header) { sheet = s; break; }
  }
  if (!sheet || !header) {
    throw new Error('No se encontró una hoja con las columnas "Código", "Reactivo" y "Peso".');
  }

  const catalogo = readCatalog(sheets);
  const advertencias: string[] = [];
  const reactivos: IecReactivoImport[] = [];
  const vistos = new Set<string>();

  for (let r = header.row + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] ?? [];
    const codigo = (row[header.codigo] ?? '').trim();
    const descripcion = (row[header.reactivo] ?? '').trim();
    const pesoRaw = row[header.peso] ?? '';
    if (!codigo && !descripcion) continue;
    if (!codigo || !descripcion) {
      if (codigo || pesoRaw) advertencias.push(`Fila ${r + 1}: falta el código o el texto del reactivo — se omitió.`);
      continue;
    }
    const peso = parsePeso(pesoRaw);
    if (peso == null || peso < 0) {
      advertencias.push(`Fila ${r + 1} (${codigo}): peso inválido "${pesoRaw}" — se omitió.`);
      continue;
    }
    if (vistos.has(codigo)) advertencias.push(`El código ${codigo} está repetido.`);
    vistos.add(codigo);

    const criterio = (header.criterio >= 0 ? (row[header.criterio] ?? '').trim() : '') || criterioDeCodigo(codigo);
    reactivos.push({
      codigo_reactivo: codigo,
      criterio,
      descripcion,
      peso,
      es_actitud_valor: /^AHV/i.test(criterio),
    });
  }
  if (!reactivos.length) throw new Error('No se encontraron reactivos válidos debajo de los encabezados.');

  // Agrupa en instrumentos respetando el orden de aparición.
  const grupos = new Map<string, IecInstrumentoImport>();
  for (const r of reactivos) {
    const { kind, elemento } = analizarCriterio(r.criterio);
    const el = elemento ? ` — Elemento ${elemento}` : '';
    let key: string; let inst: Omit<IecInstrumentoImport, 'reactivos'>;
    if (kind === 'P') {
      key = `P:${r.criterio.toUpperCase()}`;
      const nombre = catalogo.get(r.criterio.toUpperCase()) ?? `Producto ${r.criterio}`;
      inst = { titulo: `Lista de cotejo — ${nombre}`, tipo: 'lista_cotejo', producto: nombre, elemento };
    } else if (kind === 'C') {
      key = `C:${elemento ?? ''}`;
      inst = { titulo: `Cuestionario${el}`, tipo: 'cuestionario', producto: null, elemento };
    } else {
      key = `G:${elemento ?? ''}`;
      inst = { titulo: `Guía de observación${el}`, tipo: 'guia_observacion', producto: null, elemento };
    }
    if (!grupos.has(key)) grupos.set(key, { ...inst, reactivos: [] });
    grupos.get(key)!.reactivos.push(r);
  }

  const puntajeMaximo = reactivos.filter(r => !r.es_actitud_valor).reduce((s, r) => s + r.peso, 0);
  return {
    retroalimentacion: readRetroalimentacion(sheets),
    hoja: sheet.name,
    instrumentos: [...grupos.values()],
    totalReactivos: reactivos.length,
    puntajeMaximo: Math.round(puntajeMaximo * 100) / 100,
    advertencias,
  };
}
