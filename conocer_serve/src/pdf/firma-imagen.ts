// ============================================================
// pdf/firma-imagen.ts
// Las firmas se dibujan en un recuadro ancho y casi siempre ocupan solo una
// parte: en el PDF se veían diminutas. Aquí se recorta el espacio vacío
// alrededor del trazo y se coloca la firma pegada a su línea, del mismo
// tamaño para el evaluador y para el candidato.
// ============================================================

import * as zlib from 'zlib';

export interface FirmaRecortada { dataUrl: string; ancho: number; alto: number }

const FIRMA_PNG = 'data:image/png;base64,';
const MARGEN = 6;

const TABLA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = TABLA_CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function bloque(tipo: string, datos: Buffer): Buffer {
  const largo = Buffer.alloc(4);
  largo.writeUInt32BE(datos.length);
  const cuerpo = Buffer.concat([Buffer.from(tipo, 'ascii'), datos]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(cuerpo));
  return Buffer.concat([largo, cuerpo, crc]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Lee un PNG RGBA/RGB de 8 bits sin entrelazar (lo que produce un <canvas>). */
function leerPng(png: Buffer): { ancho: number; alto: number; rgba: Buffer } | null {
  if (png.length < 33 || png.readUInt32BE(0) !== 0x89504e47) return null;
  let pos = 8;
  let ancho = 0, alto = 0, tipoColor = -1, profundidad = 0, entrelazado = 0;
  const idat: Buffer[] = [];
  while (pos + 8 <= png.length) {
    const largo = png.readUInt32BE(pos);
    const tipo = png.toString('ascii', pos + 4, pos + 8);
    const datos = png.subarray(pos + 8, pos + 8 + largo);
    if (tipo === 'IHDR') {
      ancho = datos.readUInt32BE(0); alto = datos.readUInt32BE(4);
      profundidad = datos[8]; tipoColor = datos[9]; entrelazado = datos[12];
    } else if (tipo === 'IDAT') idat.push(datos);
    else if (tipo === 'IEND') break;
    pos += 12 + largo;
  }
  if (profundidad !== 8 || entrelazado !== 0 || (tipoColor !== 6 && tipoColor !== 2)) return null;
  if (!ancho || !alto || ancho * alto > 4_000_000) return null;
  const bpp = tipoColor === 6 ? 4 : 3;
  const crudo = zlib.inflateSync(Buffer.concat(idat));
  const fila = ancho * bpp;
  const pixeles = Buffer.alloc(fila * alto);
  for (let y = 0; y < alto; y++) {
    const filtro = crudo[y * (fila + 1)];
    const ini = y * (fila + 1) + 1;
    for (let x = 0; x < fila; x++) {
      const v = crudo[ini + x];
      const a = x >= bpp ? pixeles[y * fila + x - bpp] : 0;
      const b = y > 0 ? pixeles[(y - 1) * fila + x] : 0;
      const c = x >= bpp && y > 0 ? pixeles[(y - 1) * fila + x - bpp] : 0;
      const p = filtro === 1 ? a : filtro === 2 ? b : filtro === 3 ? (a + b) >> 1 : filtro === 4 ? paeth(a, b, c) : 0;
      pixeles[y * fila + x] = (v + p) & 0xff;
    }
  }
  if (bpp === 4) return { ancho, alto, rgba: pixeles };
  const rgba = Buffer.alloc(ancho * alto * 4);
  for (let i = 0, j = 0; i < pixeles.length; i += 3, j += 4) {
    rgba[j] = pixeles[i]; rgba[j + 1] = pixeles[i + 1]; rgba[j + 2] = pixeles[i + 2]; rgba[j + 3] = 255;
  }
  return { ancho, alto, rgba };
}

export function escribirPng(ancho: number, alto: number, rgba: Buffer): Buffer {
  const fila = ancho * 4;
  const crudo = Buffer.alloc((fila + 1) * alto);
  for (let y = 0; y < alto; y++) rgba.copy(crudo, y * (fila + 1) + 1, y * fila, (y + 1) * fila);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ancho, 0); ihdr.writeUInt32BE(alto, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloque('IHDR', ihdr),
    bloque('IDAT', zlib.deflateSync(crudo)),
    bloque('IEND', Buffer.alloc(0)),
  ]);
}

const cache = new Map<string, FirmaRecortada | null>();

/** Recorta el espacio vacío alrededor del trazo. Null si no es una firma legible. */
export function recortarFirma(dataUrl: string | null | undefined): FirmaRecortada | null {
  if (!dataUrl?.startsWith(FIRMA_PNG)) return null;
  if (cache.has(dataUrl)) return cache.get(dataUrl)!;
  let res: FirmaRecortada | null = null;
  try {
    const img = leerPng(Buffer.from(dataUrl.slice(FIRMA_PNG.length), 'base64'));
    if (img) {
      const { ancho, alto, rgba } = img;
      let x0 = ancho, y0 = alto, x1 = -1, y1 = -1;
      for (let y = 0; y < alto; y++) {
        for (let x = 0; x < ancho; x++) {
          const i = (y * ancho + x) * 4;
          // Tinta: un píxel visible que no sea fondo blanco.
          const tinta = rgba[i + 3] > 24 && (rgba[i] < 230 || rgba[i + 1] < 230 || rgba[i + 2] < 230);
          if (tinta) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
      }
      if (x1 >= 0) {
        x0 = Math.max(0, x0 - MARGEN); y0 = Math.max(0, y0 - MARGEN);
        x1 = Math.min(ancho - 1, x1 + MARGEN); y1 = Math.min(alto - 1, y1 + MARGEN);
        const w = x1 - x0 + 1, h = y1 - y0 + 1;
        const recorte = Buffer.alloc(w * h * 4);
        for (let y = 0; y < h; y++) rgba.copy(recorte, y * w * 4, ((y0 + y) * ancho + x0) * 4, ((y0 + y) * ancho + x1 + 1) * 4);
        res = { dataUrl: FIRMA_PNG + escribirPng(w, h, recorte).toString('base64'), ancho: w, alto: h };
      }
    }
  } catch {
    res = null;
  }
  if (!res) {
    // No se pudo leer: se usa tal cual (sin recortar), con sus medidas del encabezado.
    try {
      const png = Buffer.from(dataUrl.slice(FIRMA_PNG.length), 'base64');
      res = { dataUrl, ancho: png.readUInt32BE(16), alto: png.readUInt32BE(20) };
    } catch { res = null; }
  }
  if (cache.size > 200) cache.clear();
  cache.set(dataUrl, res);
  return res;
}

/**
 * Nodo pdfmake de una firma dentro de un espacio fijo de maxAncho × maxAlto:
 * el trazo recortado, a escala, centrado y apoyado sobre la línea de firma.
 * Así todas las firmas de un formato se ven del mismo tamaño y a la misma altura.
 */
export function imagenFirma(dataUrl: string | null | undefined, maxAncho: number, maxAlto: number): any | null {
  const f = recortarFirma(dataUrl);
  if (!f || !f.ancho || !f.alto) return null;
  const escala = Math.min(maxAncho / f.ancho, maxAlto / f.alto);
  const ancho = f.ancho * escala, alto = f.alto * escala;
  return { image: f.dataUrl, width: ancho, height: alto, alignment: 'center', margin: [0, maxAlto - alto, 0, 0] };
}
