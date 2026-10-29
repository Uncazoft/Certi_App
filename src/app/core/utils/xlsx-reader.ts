/**
 * Lector mínimo de libros de Excel (.xlsx / .xlsm) en el navegador, sin
 * dependencias: un .xlsx es un ZIP de XMLs. Se descomprime con la API nativa
 * DecompressionStream('deflate-raw') y se leen los valores ya calculados de
 * cada celda (texto, número o el resultado guardado de una fórmula).
 */

export interface XlsxSheet {
  name: string;
  /** Filas en orden; cada fila es un arreglo por índice de columna (A=0, B=1, …). */
  rows: string[][];
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;

interface ZipEntry { name: string; method: number; compSize: number; localOffset: number }

function readEntries(buf: ArrayBuffer): Map<string, ZipEntry> {
  const view = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('El archivo no es un Excel válido (.xlsx / .xlsm).');

  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(ptr, true) !== SIG_CENTRAL) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(new Uint8Array(buf, ptr + 46, nameLen));
    entries.set(name, { name, method, compSize, localOffset });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function readEntryText(buf: ArrayBuffer, entry: ZipEntry): Promise<string> {
  const view = new DataView(buf);
  const nameLen = view.getUint16(entry.localOffset + 26, true);
  const extraLen = view.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const data = new Uint8Array(buf, start, entry.compSize);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method !== 8) throw new Error('Formato de compresión no soportado en el Excel.');
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Tu navegador no permite leer archivos Excel. Usa una versión reciente de Chrome, Edge o Firefox.');
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, 'application/xml');
}

/** "AB12" → índice de columna 27. */
function columnIndex(ref: string): number {
  const letters = (ref.match(/^[A-Z]+/i)?.[0] ?? 'A').toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function textOf(el: Element): string {
  return Array.from(el.getElementsByTagName('t')).map(t => t.textContent ?? '').join('');
}

export async function readXlsx(file: File): Promise<XlsxSheet[]> {
  const buf = await file.arrayBuffer();
  const entries = readEntries(buf);
  const get = async (path: string) => {
    const e = entries.get(path);
    return e ? readEntryText(buf, e) : null;
  };

  const workbookXml = await get('xl/workbook.xml');
  if (!workbookXml) throw new Error('El archivo no contiene un libro de Excel.');
  const relsXml = await get('xl/_rels/workbook.xml.rels');
  const sharedXml = await get('xl/sharedStrings.xml');

  const shared = sharedXml
    ? Array.from(parseXml(sharedXml).getElementsByTagName('si')).map(textOf)
    : [];

  const rels = new Map<string, string>();
  if (relsXml) {
    for (const r of Array.from(parseXml(relsXml).getElementsByTagName('Relationship'))) {
      rels.set(r.getAttribute('Id') ?? '', r.getAttribute('Target') ?? '');
    }
  }

  const sheets: XlsxSheet[] = [];
  for (const s of Array.from(parseXml(workbookXml).getElementsByTagName('sheet'))) {
    const name = s.getAttribute('name') ?? 'Hoja';
    const target = rels.get(s.getAttribute('r:id') ?? '') ?? '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    const xml = await get(path);
    if (!xml) continue;

    const rows: string[][] = [];
    for (const row of Array.from(parseXml(xml).getElementsByTagName('row'))) {
      const cells: string[] = [];
      for (const c of Array.from(row.getElementsByTagName('c'))) {
        const type = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
        let value: string;
        if (type === 's') value = shared[Number(v)] ?? '';
        else if (type === 'inlineStr') value = textOf(c);
        else value = v;
        cells[columnIndex(c.getAttribute('r') ?? 'A')] = value.trim();
      }
      rows[Number(row.getAttribute('r') ?? rows.length + 1) - 1] = Array.from(cells, x => x ?? '');
    }
    sheets.push({ name, rows: Array.from(rows, r => r ?? []) });
  }
  return sheets;
}
