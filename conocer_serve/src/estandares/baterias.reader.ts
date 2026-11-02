import { inflateRawSync } from 'zlib';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PDFParser = require('pdf2json');

interface PdfTexto { x: number; y: number; R: { T: string }[] }
interface PdfDatos { Pages: { Texts: PdfTexto[] }[] }

/** Diferencia vertical máxima para considerar dos textos parte de la misma línea. */
const TOLERANCIA_Y = 0.25;

function decodificar(texto: string): string {
  try { return decodeURIComponent(texto); } catch { return texto; }
}

/**
 * Lee un PDF por posición en la página: el orden interno del archivo no siempre
 * coincide con el orden visual (a veces las opciones vienen antes que su pregunta).
 */
export function lineasDePdf(buffer: Buffer): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const parser = new PDFParser(null, false);
    parser.on('pdfParser_dataError', (e: { parserError?: Error }) => reject(e?.parserError ?? new Error('PDF inválido')));
    parser.on('pdfParser_dataReady', (datos: PdfDatos) => {
      const lineas: string[] = [];
      for (const pagina of datos.Pages) {
        const textos = [...pagina.Texts].sort((a, b) => a.y - b.y || a.x - b.x);
        let fila: PdfTexto[] = [];
        const volcar = () => {
          if (fila.length) lineas.push(fila.sort((a, b) => a.x - b.x).map((t) => t.R.map((r) => decodificar(r.T)).join('')).join(' '));
          fila = [];
        };
        for (const t of textos) {
          if (fila.length && Math.abs(t.y - fila[0].y) > TOLERANCIA_Y) volcar();
          fila.push(t);
        }
        volcar();
      }
      resolve(lineas);
    });
    parser.parseBuffer(buffer);
  });
}

/** Extrae un archivo de un ZIP (un .docx es un ZIP de XMLs). */
function archivoDeZip(buffer: Buffer, nombre: string): Buffer | null {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  let ptr = buffer.readUInt32LE(eocd + 16);
  for (let n = buffer.readUInt16LE(eocd + 10); n > 0; n--) {
    const metodo = buffer.readUInt16LE(ptr + 10);
    const comprimido = buffer.readUInt32LE(ptr + 20);
    const largoNombre = buffer.readUInt16LE(ptr + 28);
    const local = buffer.readUInt32LE(ptr + 42);
    if (buffer.toString('utf8', ptr + 46, ptr + 46 + largoNombre) === nombre) {
      const inicio = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const datos = buffer.subarray(inicio, inicio + comprimido);
      return metodo === 0 ? datos : inflateRawSync(datos);
    }
    ptr += 46 + largoNombre + buffer.readUInt16LE(ptr + 30) + buffer.readUInt16LE(ptr + 32);
  }
  return null;
}

const decodificarXml = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/**
 * Lee un Word por párrafos. Una fila de tabla con un párrafo por celda es una sola
 * línea (código, pregunta y respuesta); con más párrafos, cada uno es su propia línea.
 */
export function lineasDeDocx(buffer: Buffer): string[] {
  const xml = archivoDeZip(buffer, 'word/document.xml');
  if (!xml) throw new Error('Documento de Word inválido');
  const lineas: string[] = [];
  let parrafo = '';
  let celda: string[] | null = null;
  let fila: string[][] | null = null;
  const fichas = /<w:tr[ >]|<\/w:tr>|<w:tc[ >]|<\/w:tc>|<\/w:p>|<w:tab\/>|<w:br\/>|<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g;
  for (const m of xml.toString('utf8').matchAll(fichas)) {
    const f = m[0];
    if (f.startsWith('<w:t>') || f.startsWith('<w:t ')) parrafo += decodificarXml(m[1] ?? '');
    else if (f === '<w:tab/>' || f === '<w:br/>') parrafo += ' ';
    else if (f === '</w:p>') {
      const texto = parrafo.trim();
      parrafo = '';
      if (!texto) continue;
      if (celda) celda.push(texto); else lineas.push(texto);
    } else if (f.startsWith('<w:tr')) fila = [];
    else if (f === '</w:tr>') {
      if (fila?.some((c) => c.length > 1)) lineas.push(...fila.flat());
      else if (fila?.length) lineas.push(fila.flat().join(' '));
      fila = null;
    } else if (f.startsWith('<w:tc')) celda = [];
    else if (f === '</w:tc>') {
      if (celda?.length) fila?.push(celda);
      celda = null;
    }
  }
  return lineas;
}

export const TIPOS_BATERIA = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export function lineasDeDocumento(buffer: Buffer, mimetype: string): Promise<string[]> {
  return mimetype === TIPOS_BATERIA.pdf ? lineasDePdf(buffer) : Promise.resolve(lineasDeDocx(buffer));
}
