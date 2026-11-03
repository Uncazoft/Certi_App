/**
 * Límites de carga que ve el usuario. Replican la política del backend
 * (`conocer_serve/src/common/archivos/politica-archivos.ts`), que es la que
 * manda; aquí sirven para avisar antes de subir y para decir los límites junto
 * a cada campo. Si cambias un valor, cámbialo en los dos lados.
 */

const MB = 1024 * 1024;

interface Formato { nombre: string; mime: string; extensiones: string[] }

const PDF: Formato = { nombre: 'PDF', mime: 'application/pdf', extensiones: ['pdf'] };
const JPG: Formato = { nombre: 'JPG', mime: 'image/jpeg', extensiones: ['jpg', 'jpeg'] };
const PNG: Formato = { nombre: 'PNG', mime: 'image/png', extensiones: ['png'] };
const WEBP: Formato = { nombre: 'WEBP', mime: 'image/webp', extensiones: ['webp'] };
const MP4: Formato = { nombre: 'MP4', mime: 'video/mp4', extensiones: ['mp4'] };
const DOCX: Formato = { nombre: 'Word (.docx)', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extensiones: ['docx'] };
const XLSX: Formato = { nombre: 'Excel (.xlsx)', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extensiones: ['xlsx', 'xlsm'] };

export interface PoliticaArchivo {
  formatos: Formato[];
  maxBytes: number;
}

export const POLITICA_ARCHIVOS = {
  /** INE, CURP, comprobantes y documentos del evaluador. */
  documento: { formatos: [PDF, JPG, PNG, WEBP], maxBytes: 10 * MB },
  /** Productos, fotos de la evaluación, diagnóstico presencial y formatos firmados en papel. */
  evidencia: { formatos: [PDF, JPG, PNG, WEBP, MP4], maxBytes: 20 * MB },
  fotoPerfil: { formatos: [JPG, PNG, WEBP], maxBytes: 5 * MB },
  /** IEC en PDF o Word para leer las baterías de preguntas. */
  documentoIec: { formatos: [PDF, DOCX], maxBytes: 20 * MB },
  /**
   * Excel del IEC: se lee en el navegador y solo viaja el resultado (JSON). El
   * tope protege la memoria del navegador; un instrumento real pesa mucho menos.
   */
  excelIec: { formatos: [XLSX], maxBytes: 10 * MB },
} satisfies Record<string, PoliticaArchivo>;

export type CategoriaArchivo = keyof typeof POLITICA_ARCHIVOS;

/** Valor para el atributo `accept` del `<input type="file">`. */
export function acceptDe(c: CategoriaArchivo): string {
  return POLITICA_ARCHIVOS[c].formatos.flatMap(f => [f.mime, ...f.extensiones.map(e => '.' + e)]).join(',');
}

function listaFormatos(p: PoliticaArchivo): string {
  const n = p.formatos.map(f => f.nombre);
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} o ${n[n.length - 1]}` : n[0];
}

/** Texto de ayuda junto al campo, p. ej. "PDF, JPG, PNG o WEBP · máximo 10 MB". */
export function ayudaDe(c: CategoriaArchivo): string {
  const p = POLITICA_ARCHIVOS[c];
  return `${listaFormatos(p)} · máximo ${p.maxBytes / MB} MB`;
}

/** Motivo para rechazar el archivo antes de subirlo, o null si cumple la política. */
export function validarArchivo(file: File, c: CategoriaArchivo): string | null {
  const p = POLITICA_ARCHIVOS[c];
  if (!file.size) return 'El archivo está vacío. Vuelve a seleccionarlo.';
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  // Los formatos de Office llegan con tipos variables (o ninguno, y .xlsm tiene el suyo):
  // para ellos basta la extensión. El backend revisa el contenido real.
  const ok = p.formatos.some(f => f.extensiones.includes(ext)
    && (!file.type || file.type === f.mime || f === DOCX || f === XLSX));
  if (!ok) return `Formato no permitido. Usa ${listaFormatos(p)}.`;
  if (file.size > p.maxBytes) {
    return `El archivo pesa ${(file.size / MB).toFixed(1)} MB y el máximo es ${p.maxBytes / MB} MB.`;
  }
  return null;
}
