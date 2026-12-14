/**
 * Fecha y hora en que la cámara tomó una foto JPEG, leída de su EXIF
 * (DateTimeOriginal; si no está, DateTime). Devuelve "AAAA-MM-DD HH:MM:SS"
 * tal como lo registró el teléfono (hora local, sin zona), o null si el
 * archivo no la trae o no es JPEG.
 */
export function fechaTomaJpeg(buf: Buffer): string | null {
  try {
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
    let i = 2;
    while (i + 4 <= buf.length) {
      if (buf[i] !== 0xff) return null;
      const marca = buf[i + 1];
      if (marca === 0xda || marca === 0xd9) return null; // empieza la imagen: ya no hay metadatos
      const largo = buf.readUInt16BE(i + 2);
      if (marca === 0xe1 && buf.toString('latin1', i + 4, i + 10) === 'Exif\0\0') {
        return leerTiff(buf.subarray(i + 10, i + 2 + largo));
      }
      i += 2 + largo;
    }
  } catch { /* EXIF dañado: se ignora */ }
  return null;
}

function leerTiff(t: Buffer): string | null {
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o: number) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const etiquetas = (ifd: number) => {
    const m = new Map<number, number>();
    const n = u16(ifd);
    for (let k = 0; k < n; k++) {
      const e = ifd + 2 + k * 12;
      m.set(u16(e), u32(e + 8)); // valor / desplazamiento
    }
    return m;
  };
  const texto = (off: number | undefined) => {
    if (off === undefined || off + 19 > t.length) return null;
    const s = t.toString('latin1', off, off + 19);
    const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s);
    if (!m || m[1] === '0000') return null;
    return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;
  };
  const ifd0 = etiquetas(u32(4));
  const exifPtr = ifd0.get(0x8769);
  const original = exifPtr !== undefined ? texto(etiquetas(exifPtr).get(0x9003)) : null;
  return original ?? texto(ifd0.get(0x0132));
}
