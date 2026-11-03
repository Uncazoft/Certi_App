/**
 * Política única de cargas de archivos. Los límites se ajustan aquí; los
 * controladores solo eligen la categoría (ver ArchivoInterceptor) y el frontend
 * replica estos mismos valores en `src/app/core/utils/politica-archivos.ts`.
 *
 * Criterios (sin métricas históricas: son estimaciones técnicas, no medidas):
 * - Un PDF digital pesa decenas o cientos de KB; un escaneo a 300 ppp, de 0.5 a
 *   3 MB por página. Una foto de celular, de 2 a 6 MB. Por eso los documentos
 *   admiten 10 MB: un escaneo de 3 a 5 páginas o una foto sin recomprimir.
 * - Las evidencias admiten además video corto; 20 MB es cerca de un minuto en
 *   720p. Es el mayor límite del sistema y también el mayor consumo de RAM por
 *   petición (multer guarda el archivo en memoria antes de enviarlo a Storage).
 * - Nada se comprime ni se redimensiona: el original es el documento que se
 *   evalúa y se conserva tal cual.
 * - Siempre un archivo por petición; así el tope de memoria por carga es el
 *   tamaño máximo de su categoría.
 */

const MB = 1024 * 1024;

/** Firma de bytes iniciales que identifica el formato real del archivo. */
interface Formato {
  mime: string;
  extensiones: string[];
  /** Comprueba los primeros bytes; la extensión y el MIME del navegador no bastan. */
  esValido: (b: Buffer) => boolean;
  nombre: string;
}

const empiezaCon = (b: Buffer, firma: number[], desde = 0) =>
  b.length >= desde + firma.length && firma.every((v, i) => b[desde + i] === v);
const ascii = (b: Buffer, texto: string, desde = 0) => b.toString('latin1', desde, desde + texto.length) === texto;

export const FORMATOS = {
  pdf: { mime: 'application/pdf', extensiones: ['pdf'], nombre: 'PDF', esValido: (b) => ascii(b, '%PDF-') },
  jpg: { mime: 'image/jpeg', extensiones: ['jpg', 'jpeg'], nombre: 'JPG', esValido: (b) => empiezaCon(b, [0xff, 0xd8, 0xff]) },
  png: { mime: 'image/png', extensiones: ['png'], nombre: 'PNG', esValido: (b) => empiezaCon(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  webp: { mime: 'image/webp', extensiones: ['webp'], nombre: 'WEBP', esValido: (b) => ascii(b, 'RIFF') && ascii(b, 'WEBP', 8) },
  mp4: { mime: 'video/mp4', extensiones: ['mp4'], nombre: 'MP4', esValido: (b) => ascii(b, 'ftyp', 4) },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extensiones: ['docx'], nombre: 'Word (.docx)',
    // Un .docx es un ZIP; la comprobación completa la hace el lector al abrirlo.
    esValido: (b) => empiezaCon(b, [0x50, 0x4b, 0x03, 0x04]),
  },
} satisfies Record<string, Formato>;

export interface PoliticaCategoria {
  /** Para qué sirve la carga; aparece en los mensajes de error. */
  descripcion: string;
  /** La misma, con artículo: "el documento", "la evidencia". */
  conArticulo: string;
  formatos: Formato[];
  maxBytes: number;
}

export const POLITICA_ARCHIVOS = {
  /** INE, CURP, comprobantes y demás documentos del candidato y del evaluador. */
  documento: {
    descripcion: 'documento', conArticulo: 'el documento',
    formatos: [FORMATOS.pdf, FORMATOS.jpg, FORMATOS.png, FORMATOS.webp],
    maxBytes: 10 * MB,
  },
  /** Productos, fotos de la evaluación, diagnóstico presencial y formatos firmados en papel. */
  evidencia: {
    descripcion: 'evidencia', conArticulo: 'la evidencia',
    formatos: [FORMATOS.pdf, FORMATOS.jpg, FORMATOS.png, FORMATOS.webp, FORMATOS.mp4],
    maxBytes: 20 * MB,
  },
  /** Foto de perfil: se muestra pequeña, pero se valida su rostro y se usa en los formatos. */
  fotoPerfil: {
    descripcion: 'foto de perfil', conArticulo: 'la foto de perfil',
    formatos: [FORMATOS.jpg, FORMATOS.png, FORMATOS.webp],
    maxBytes: 5 * MB,
  },
  /** IEC en PDF o Word del que se leen las baterías de preguntas (solo se lee, no se guarda). */
  documentoIec: {
    descripcion: 'IEC', conArticulo: 'el IEC',
    formatos: [FORMATOS.pdf, FORMATOS.docx],
    maxBytes: 20 * MB,
  },
} satisfies Record<string, PoliticaCategoria>;

export type CategoriaArchivo = keyof typeof POLITICA_ARCHIVOS;

/**
 * Peticiones JSON. Las firmas viajan como imagen PNG en base64 dentro del JSON:
 * en pantallas de alta densidad (3x) una sola firma puede pasar de 100 KB, que
 * es el límite por defecto de Express, y el diagnóstico lleva dos. La
 * importación del IEC (leído en el navegador) también va en JSON. 2 MB cubre
 * ambos casos con holgura y sigue acotando la memoria por petición.
 */
export const LIMITE_JSON = '2mb';

export function textoFormatos(c: PoliticaCategoria): string {
  const nombres = c.formatos.map((f) => f.nombre);
  return nombres.length > 1 ? `${nombres.slice(0, -1).join(', ')} o ${nombres.at(-1)}` : nombres[0];
}

export function textoMaximo(c: PoliticaCategoria): string {
  return `${Math.round(c.maxBytes / MB)} MB`;
}
