/**
 * Extrae las baterías de preguntas del texto de un IEC: los cuestionarios y las
 * situaciones emergentes del cuerpo, y las respuestas de los Anexos 2 y 3.
 * Trabaja sobre líneas de texto ya ordenadas, sin importar si vienen de PDF o Word.
 */

export interface BateriaOpcion { id: string; texto: string }

export interface BateriaPregunta {
  orden: number;
  enunciado: string;
  opciones: BateriaOpcion[];
  correcta: string | null;
}

export interface BateriaExtraida {
  codigo_reactivo: string;
  titulo: string;
  preguntas: BateriaPregunta[];
}

export interface BateriasExtraidas {
  baterias: BateriaExtraida[];
  advertencias: string[];
}

const CODIGO = /\b\d+\.\d+\/\d+-[A-Za-z]+\d*E\d+\b/;
const CODIGO_BATERIA = /^\d+\.\d+\/\d+-(C|R)\d*E\d+$/i;

/** Encabezados y pies de página del formato, que cortan preguntas entre páginas. */
const RUIDO = [
  /^FIRMA DEL (CANDIDATO|EVALUADOR)/i,
  /^Formato de Instrumento de Evaluaci[oó]n/i,
  /^N-FO-\d+/i,
  /^INSTRUMENTO DE EVALUACI[OÓ]N DE COMPETENCIA/i,
  /^P[aá]gina \d+ de\s*\d*/i,
  /^Versi[oó]n\b/i,
  /^\d+\.\d+$/,
  /^Reactivo\b/i,
];

/** El encabezado de tabla también cierra: el título del siguiente reactivo puede ir antes de su código. */
const CIERRE = /^(C[oó]digo del\b|Cuestionario \d+\s*:|Lista de Cotejo \d*|Gu[ií]a de Observaci[oó]n|[IVX]+\.\s+\S)/i;
const PREGUNTA = /^(\d+)\s*[.)]\s*(.+)$/;
const OPCION = /^([a-e])\s*\)\s*(.*)$/i;
const FILA_ANEXO = /^(\d+)\s*[.)]\s*(.+?)\s+([a-e])\)$/i;

const limpiar = (s: string) => s.replace(/\s+/g, ' ').trim();
const comparable = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

function sinRuido(lineas: string[]): string[] {
  return lineas.map(limpiar).filter((l) => l && !RUIDO.some((r) => r.test(l)));
}

/** Título del reactivo: lo que sigue al código, sin el peso de la columna derecha. */
function tituloDe(linea: string, codigo: string): string {
  return limpiar(linea.replace(codigo, '').replace(/\s+\d+\.\d{2}\s*$/, ''));
}

function leerCuerpo(lineas: string[]): BateriaExtraida[] {
  const encontradas = new Map<string, BateriaExtraida>();
  let actual: BateriaExtraida | null = null;
  let estado: 'titulo' | 'espera' | 'pregunta' | 'opcion' = 'titulo';

  const cerrar = () => {
    // Una situación emergente aparece primero en la guía, sin preguntas: solo cuenta la que las trae.
    if (actual?.preguntas.length) encontradas.set(actual.codigo_reactivo, actual);
    actual = null;
  };

  for (const linea of lineas) {
    const codigo = linea.match(CODIGO)?.[0];
    if (codigo) {
      cerrar();
      if (CODIGO_BATERIA.test(codigo)) {
        actual = { codigo_reactivo: codigo, titulo: tituloDe(linea, codigo), preguntas: [] };
        estado = 'titulo';
      }
      continue;
    }
    if (CIERRE.test(linea)) { cerrar(); continue; }
    if (!actual) continue;
    const bateria: BateriaExtraida = actual;

    if (/^Instrucciones\b/i.test(linea)) { estado = 'espera'; continue; }

    const opciones = linea.split(/\s+(?=[a-e]\)\s)/i);
    if (OPCION.test(opciones[0]) && bateria.preguntas.length) {
      for (const parte of opciones) {
        const m = parte.match(OPCION);
        if (m) bateria.preguntas[bateria.preguntas.length - 1].opciones.push({ id: m[1].toLowerCase(), texto: limpiar(m[2]) });
      }
      estado = 'opcion';
      continue;
    }

    const pregunta = linea.match(PREGUNTA);
    if (pregunta) {
      bateria.preguntas.push({ orden: Number(pregunta[1]), enunciado: limpiar(pregunta[2]), opciones: [], correcta: null });
      estado = 'pregunta';
      continue;
    }

    if (estado === 'titulo') bateria.titulo = limpiar(`${bateria.titulo} ${linea}`);
    if (estado === 'pregunta') {
      const p = bateria.preguntas[bateria.preguntas.length - 1];
      p.enunciado = limpiar(`${p.enunciado} ${linea}`);
    }
    if (estado === 'opcion') {
      const opcionesActuales = bateria.preguntas[bateria.preguntas.length - 1].opciones;
      const o = opcionesActuales[opcionesActuales.length - 1];
      o.texto = limpiar(`${o.texto} ${linea}`);
    }
  }
  cerrar();
  return [...encontradas.values()];
}

interface FilaAnexo { orden: number; inicio: string; correcta: string | null }

/** Tablas de respuestas: una batería nueva empieza cada vez que la numeración vuelve a 1. */
function leerAnexo(lineas: string[]): FilaAnexo[][] {
  const grupos: FilaAnexo[][] = [];
  for (const cruda of lineas) {
    const linea = limpiar(cruda.replace(CODIGO, ''));
    if (!linea) continue;
    const fila = linea.match(FILA_ANEXO);
    const pregunta = fila ? null : linea.match(PREGUNTA);
    if (fila || pregunta) {
      const orden = Number((fila ?? pregunta)![1]);
      if (orden === 1 || !grupos.length) grupos.push([]);
      grupos[grupos.length - 1].push({ orden, inicio: (fila ?? pregunta)![2], correcta: fila ? fila[3].toLowerCase() : null });
      continue;
    }
    // Respuesta en su propia línea, separada de la pregunta.
    const suelta = linea.match(/^([a-e])\)$/i);
    const ultima = grupos[grupos.length - 1]?.[grupos[grupos.length - 1].length - 1];
    if (suelta && ultima && !ultima.correcta) ultima.correcta = suelta[1].toLowerCase();
  }
  return grupos;
}

export function extraerBaterias(lineasOriginales: string[]): BateriasExtraidas {
  const lineas = sinRuido(lineasOriginales);
  const inicioAnexo2 = lineas.findIndex((l) => /^ANEXO\s*2\b/i.test(l));
  const inicioAnexo1 = lineas.findIndex((l) => /^ANEXO\s*1\b/i.test(l));
  const finCuerpo = [inicioAnexo1, inicioAnexo2].filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? lineas.length;

  const baterias = leerCuerpo(lineas.slice(0, finCuerpo));
  const advertencias: string[] = [];

  if (inicioAnexo2 < 0) {
    advertencias.push('No se encontró el Anexo 2 con las respuestas: captura las respuestas correctas a mano.');
  } else {
    const pendientes = [...baterias];
    for (const grupo of leerAnexo(lineas.slice(inicioAnexo2))) {
      const inicio = comparable(grupo[0].inicio).slice(0, 30);
      const i = pendientes.findIndex((b) => comparable(b.preguntas[0]?.enunciado ?? '').startsWith(inicio));
      if (i < 0) {
        advertencias.push(`El anexo trae respuestas de una batería que no se identificó («${grupo[0].inicio.slice(0, 60)}»).`);
        continue;
      }
      const [bateria] = pendientes.splice(i, 1);
      for (const fila of grupo) {
        const pregunta = bateria.preguntas.find((p) => p.orden === fila.orden);
        if (pregunta) pregunta.correcta = fila.correcta;
      }
    }
  }

  for (const b of baterias) {
    for (const p of b.preguntas) {
      const donde = `${b.codigo_reactivo}, pregunta ${p.orden}`;
      if (p.opciones.length < 2) advertencias.push(`${donde}: no se identificaron sus opciones.`);
      if (!p.correcta) advertencias.push(`${donde}: falta la respuesta correcta.`);
      else if (p.opciones.length && !p.opciones.some((o) => o.id === p.correcta)) {
        advertencias.push(`${donde}: la respuesta «${p.correcta})» no está entre sus opciones.`);
      }
    }
  }
  return { baterias, advertencias };
}
