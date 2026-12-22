// ============================================================
// pdf/formatos.template.ts (backend Node.js)
// Formatos de la ECE: Carta de diagnóstico, Carta de Solicitud de Interés,
// Plan de Evaluación, Cédula de Evaluación e Instrumento de Evaluación.
// Cada formato lleva su propia firma del candidato, dibujada para ese documento.
// ============================================================

import * as fs from 'fs';
import * as path from 'path';
import { imagenFirma } from './firma-imagen';

const ASSETS_DIR = path.join(__dirname, 'assets');
const LOGO_LEFT_PATH = path.join(ASSETS_DIR, 'logo-redconocer.png');
const LOGO_RIGHT_PATH = path.join(ASSETS_DIR, 'logo-unipoli.png');
const SHADE = '#E5E7EB';
export const ECE_NOMBRE = 'ECE065-11 UNIVERSIDAD POLITÉCNICA DE DURANGO';

/** Fecha larga en español. Una fecha sin hora (YYYY-MM-DD) no se recorre por la zona horaria. */
export function fechaLarga(value: string | null | undefined): string {
  if (!value) return '';
  // QA-0031: un timestamp a medianoche UTC (planned_start) también es una fecha sin hora.
  const soloFecha = /^\d{4}-\d{2}-\d{2}([T ]00:00:00(\.0+)?(Z|\+00(:00)?)?)?$/.test(value);
  const date = new Date(soloFecha ? `${value.slice(0, 10)}T12:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('es-MX', {
    day: '2-digit', month: 'long', year: 'numeric', timeZone: soloFecha ? 'UTC' : 'America/Mexico_City',
  });
}

function logo(imagePath: string, width: number, height: number): any {
  if (fs.existsSync(imagePath)) return { image: imagePath, width, height };
  return { canvas: [{ type: 'rect', x: 0, y: 0, w: width, h: height, lineWidth: 0 }] };
}

function membrete(): any {
  return {
    columns: [
      { stack: [logo(LOGO_LEFT_PATH, 58, 34)], width: 'auto' },
      { text: '', width: '*' },
      { stack: [logo(LOGO_RIGHT_PATH, 75, 24)], width: 'auto' },
    ],
    margin: [0, 0, 0, 10],
  };
}

function firma(dataUrl: string | null | undefined, nombre: string, rol: string): any {
  const trazo = imagenFirma(dataUrl, 150, 55) ?? { text: ' ', margin: [0, 26, 0, 26] };
  return {
    stack: [
      trazo,
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 190, y2: 0, lineWidth: 0.5 }], alignment: 'center' },
      { text: nombre || ' ', fontSize: 8.5, bold: true, alignment: 'center', margin: [0, 3, 0, 0] },
      { text: rol, fontSize: 7.5, alignment: 'center', color: '#555555' },
    ],
    unbreakable: true,
  };
}

function opcion(marcada: boolean, texto: string): any {
  return {
    columns: [
      { width: 16, table: { widths: [8], heights: [8], body: [[{ text: marcada ? 'X' : ' ', fontSize: 7, bold: true, alignment: 'center', margin: [0, -1, 0, -1] }]] } },
      { width: '*', text: texto, fontSize: 10 },
    ],
    margin: [0, 3, 0, 3],
  };
}

function filaDato(etiqueta: string, valor: string): any[] {
  return [
    { text: etiqueta, bold: true, fontSize: 8.5, fillColor: SHADE },
    { text: valor || ' ', fontSize: 8.5 },
  ];
}

const baseDoc = {
  pageSize: 'LETTER',
  defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.15 },
};

// ─── Carta de diagnóstico ───────────────────────────────────────────────────

export interface CartaDiagnosticoData {
  estandarCodigo: string; estandarNombre: string; fecha: string;
  modalidad: string; nivelCarta: string | null; decision: string | null;
  nombre: string; firma: string | null;
}

export function cartaDiagnosticoTemplate(d: CartaDiagnosticoData): any {
  const medio = d.modalidad === 'en_linea' ? 'a través de un formulario en línea' : 'de manera presencial';
  return {
    ...baseDoc,
    pageMargins: [60, 40, 60, 50],
    content: [
      membrete(),
      { text: `Diagnóstico ${d.estandarCodigo}.- ${d.estandarNombre}.`, bold: true, fontSize: 12, alignment: 'center', margin: [0, 6, 0, 8] },
      { text: `Fecha: ${fechaLarga(d.fecha)}`, alignment: 'right', margin: [0, 0, 0, 14] },
      { text: 'A quien Corresponda', bold: true },
      { text: 'P R E S E N T E.-', bold: true, margin: [0, 0, 0, 12] },
      { text: `Por medio de la presente confirmo haber realizado la evaluación diagnóstica ${medio}.`, margin: [0, 0, 0, 10] },
      { text: 'En ese diagnóstico el resultado fue:', margin: [0, 0, 0, 6] },
      opcion(d.nivelCarta === 'Favorable', 'Favorable (Se sugiere continuar con el proceso de certificación)'),
      opcion(d.nivelCarta === 'Suficiente', 'Suficiente (Se sugiere alinear algunos conocimientos previos a la certificación)'),
      opcion(d.nivelCarta === 'Bajo', 'Bajo (Se sugiere tomar capacitación previo a la certificación)'),
      { text: 'Independientemente del resultado mi decisión es:', margin: [0, 12, 0, 6] },
      opcion(d.decision === 'participar', 'Participar en el proceso de evaluación con fines de certificación.'),
      opcion(d.decision === 'curso_taller', 'Atender la recomendación de tomar capacitación o alineación previa al proceso de evaluación con fines de certificación.'),
      { text: `Nombre Completo: ${d.nombre}`, margin: [0, 26, 0, 8], alignment: 'center' },
      firma(d.firma, '', 'Firma'),
    ],
  };
}

// ─── Carta de Solicitud de Interés ──────────────────────────────────────────

export interface CartaInteresData {
  estandarCodigo: string; estandarNombre: string; fecha: string; nombre: string; firma: string | null;
}

/** Texto de la carta tal como aparece en el formato. La pantalla muestra este mismo texto. */
export function cartaInteresTemplate(d: CartaInteresData): any {
  return {
    ...baseDoc,
    pageMargins: [60, 40, 60, 50],
    content: [
      membrete(),
      { text: 'Carta de Solicitud de Interés de Certificación', bold: true, fontSize: 12, alignment: 'center', margin: [0, 6, 0, 8] },
      { text: `Fecha: ${fechaLarga(d.fecha)}`, alignment: 'right', margin: [0, 0, 0, 14] },
      { text: 'A quien Corresponda', bold: true },
      { text: 'P R E S E N T E.-', bold: true, margin: [0, 0, 0, 12] },
      {
        text: `Por medio de la presente y considerando el resultado obtenido en la evaluación diagnostica, manifiesto mi interés y compromiso para realizar el proceso de evaluación con fines de certificación en el Estándar de Competencia ${d.estandarCodigo}.- ${d.estandarNombre}.`,
        alignment: 'justify', margin: [0, 0, 0, 10],
      },
      {
        text: 'Con la intención de validar el proceso de evaluación y el Portafolio de Evidencias en el Estándar de Competencia en cuestión, mismo que se genera a través de un sistema digital, autorizo que mi firma autógrafa que plasmo en esta carta respalde los siguientes documentos:',
        alignment: 'justify', margin: [0, 0, 0, 6],
      },
      { ul: ['Plan de evaluación', 'Instrumento de evaluación', 'Cédula de juicio'], margin: [20, 0, 0, 10] },
      {
        text: 'De igual manera manifiesto que recibí el tríptico de los Derechos y Obligaciones de los Usuarios del Sistema Nacional de Competencias como parte de la información y orientación previa a mi decisión de iniciar el proceso de evaluación.',
        alignment: 'justify', margin: [0, 0, 0, 10],
      },
      { text: 'Se extiende la presente para hacer constar mi conformidad.', margin: [0, 0, 0, 26] },
      { text: `Nombre Completo: ${d.nombre}`, alignment: 'center', margin: [0, 0, 0, 8] },
      firma(d.firma, '', 'Firma'),
    ],
  };
}

// ─── Plan de Evaluación ─────────────────────────────────────────────────────

export interface PlanActividad { tipo: string; descripcion: string; fecha?: string | null }
export interface PlanAcuerdo { lugar?: string | null; fecha?: string | null; horario?: string | null }
export interface PlanData {
  evaluador: string; candidato: string; estandarCodigo: string; estandarNombre: string; fecha: string;
  resultadoDiagnostico: string; sugirioCapacitacion: boolean;
  actividades: PlanActividad[]; requerimientos: { cantidad?: string | number; requerimiento: string }[];
  responsableInsumos: string; puntajeMinimo: number | null;
  evaluacion: PlanAcuerdo; presentacion: PlanAcuerdo;
  firmaEvaluador: string | null; firmaCandidato: string | null; aceptado: boolean;
}

const SECCIONES_PLAN: { tipo: string; titulo: string }[] = [
  { tipo: 'desempeno', titulo: 'DESEMPEÑOS (Acciones) a evaluarse con técnica de Campo e instrumento Guías de Observación' },
  { tipo: 'producto', titulo: 'PRODUCTOS (Evidencia Física) a evaluarse con técnica de gabinete y con instrumento Listas de Cotejo' },
  { tipo: 'conocimiento', titulo: 'CONOCIMIENTOS (Temas) a evaluarse con técnica de gabinete y con instrumentos Cuestionarios' },
  { tipo: 'ahv', titulo: 'ACTITUDES, HÁBITOS Y VALORES (Acciones o productos) a evaluarse con Guías de observación o Lista de cotejo' },
  { tipo: 'emergente', titulo: 'Situaciones emergentes (Acciones o conocimientos) a evaluarse con técnicas de campo o gabinete y con instrumentos Guías de observación o Cuestionarios' },
];

function encabezadoTabla(titulo: string, columnas: number): any[] {
  return [
    { text: titulo, bold: true, fontSize: 8.5, fillColor: SHADE, colSpan: columnas },
    ...Array(columnas - 1).fill({}),
  ];
}

function tablaAcuerdo(titulo: string, a: PlanAcuerdo): any {
  return {
    table: {
      widths: ['*', 90, 90],
      body: [
        encabezadoTabla(titulo, 3),
        ['Lugar', 'Fecha', 'Horario'].map((t) => ({ text: t, bold: true, fontSize: 8.5 })),
        [a.lugar || ' ', fechaLarga(a.fecha) || ' ', a.horario || ' '].map((t) => ({ text: t, fontSize: 8.5 })),
      ],
    },
    margin: [0, 0, 0, 8],
    unbreakable: true,
  };
}

export function planEvaluacionTemplate(d: PlanData): any {
  const secciones = SECCIONES_PLAN
    .map((s) => ({ ...s, filas: d.actividades.filter((a) => a.tipo === s.tipo) }))
    .filter((s) => s.filas.length)
    .map((s) => ({
      table: {
        headerRows: 1,
        widths: [24, '*', 90],
        body: [
          encabezadoTabla(s.titulo, 3),
          ['No.', 'Actividades y forma a desarrollar', 'Fecha'].map((t) => ({ text: t, bold: true, fontSize: 8 })),
          ...s.filas.map((a, i) => [
            { text: String(i + 1), fontSize: 8.5 },
            { text: a.descripcion, fontSize: 8.5 },
            { text: fechaLarga(a.fecha) || ' ', fontSize: 8.5 },
          ]),
        ],
      },
      margin: [0, 0, 0, 8],
    }));

  return {
    ...baseDoc,
    pageMargins: [40, 36, 40, 40],
    content: [
      membrete(),
      { text: 'ECE/OC  ·  Plan de Evaluación', bold: true, fontSize: 12, alignment: 'center', margin: [0, 0, 0, 8] },
      {
        table: {
          widths: [120, '*'],
          body: [
            filaDato('Evaluador:', d.evaluador),
            filaDato('ECE/CE:', ECE_NOMBRE),
            filaDato('Fecha:', fechaLarga(d.fecha)),
            filaDato('Estándar de Competencia:', `${d.estandarCodigo}.- ${d.estandarNombre}`),
            filaDato('Candidata(o):', d.candidato),
            filaDato('Resultado del Diagnóstico:', d.resultadoDiagnostico),
            filaDato('Se sugirió capacitación:', d.sugirioCapacitacion ? 'Sí' : 'No'),
          ],
        },
        margin: [0, 0, 0, 8],
      },
      ...secciones,
      {
        table: {
          widths: [50, '*'],
          body: [
            encabezadoTabla('Requerimientos para el desarrollo de la evaluación', 2),
            ['Cantidad', 'Requerimiento'].map((t) => ({ text: t, bold: true, fontSize: 8 })),
            ...(d.requerimientos.length
              ? d.requerimientos.map((r) => [{ text: String(r.cantidad ?? ''), fontSize: 8.5 }, { text: r.requerimiento, fontSize: 8.5 }])
              : [[{ text: ' ', fontSize: 8.5 }, { text: ' ', fontSize: 8.5 }]]),
            [{ text: `Responsable de proveer los insumos: ${d.responsableInsumos || ' '}`, colSpan: 2, fontSize: 8.5, bold: true }, {}],
          ],
        },
        margin: [0, 0, 0, 8],
      },
      {
        table: {
          widths: [50, '*'],
          body: [
            encabezadoTabla('Aspectos a cubrir para obtener juicio de competente', 2),
            [{ text: 'Primero:', bold: true, fontSize: 8.5 }, { text: `La suma total del peso relativo de los reactivos del IEC que se aplique sea igual o mayor a: ${d.puntajeMinimo ?? '—'}`, fontSize: 8.5 }],
            [{ text: 'Segundo:', bold: true, fontSize: 8.5 }, { text: 'Existe al menos un reactivo cumplido para cada criterio de evaluación.', fontSize: 8.5 }],
          ],
        },
        margin: [0, 0, 0, 8],
      },
      tablaAcuerdo('Acuerdo para el desarrollo de la evaluación', d.evaluacion),
      tablaAcuerdo('Acuerdo para la presentación de los resultados de la evaluación (no puede ser mayor a cinco días hábiles posterior a la evaluación)', d.presentacion),
      {
        text: 'Con la firma del presente confirmo que: se me proporcionó información suficiente y detallada respecto a los desempeños, productos y conocimientos a demostrar durante la evaluación, así como los lugares, fechas y horarios en que se realizará; y se me proporcionó y explicó el tríptico Derechos y Obligaciones de los usuarios del Sistema Nacional de Competencias.',
        fontSize: 8.5, margin: [0, 2, 0, 6], alignment: 'justify',
      },
      { text: 'Notas:', bold: true, fontSize: 8.5 },
      {
        ul: [
          'Previo a la solicitud del certificado, el proceso de evaluación será revisado por un Grupo de Dictamen, para asegurar que el evaluador trabajó en apego a la normatividad establecida por el CONOCER y a lo solicitado en el Estándar de Competencia.',
          'En caso de que el Grupo de Dictamen determine que el evaluador NO se apegó a la normatividad el proceso de evaluación tendrá que reponerse al candidato, sin costo y con un evaluador distinto.',
          'Si el Grupo de Dictamen ratifica el juicio dado por el evaluador, el CE/EI se pondrá en contacto con el candidato para indicarle los trámites correspondientes ante la ECE/OC para la emisión del Certificado de competencia.',
        ],
        fontSize: 8, margin: [0, 2, 0, 14],
      },
      {
        columns: [
          firma(d.firmaEvaluador, d.evaluador, 'Nombre y firma del Evaluador'),
          firma(d.aceptado ? d.firmaCandidato : null, d.candidato, d.aceptado ? 'Nombre y firma del Candidato(a) · Estoy de acuerdo' : 'Nombre y firma del Candidato(a)'),
        ],
        columnGap: 20,
      },
      { text: '*SE DEBERÁ ENTREGAR COPIA DE ESTE DOCUMENTO AL CANDIDATO', fontSize: 7.5, italics: true, margin: [0, 10, 0, 0] },
    ],
  };
}

// ─── Cédula de Evaluación ───────────────────────────────────────────────────

export interface CedulaPdfData {
  evaluador: string; candidato: string; estandarCodigo: string; estandarNombre: string; fecha: string;
  puntajeObtenido: number | null; puntajeMinimo: number | null; juicio: string | null;
  mejoresPracticas: string | null; areasOportunidad: string[]; noCubiertos: string[];
  recomendaciones: string | null; incidencias: string | null;
  aceptado: boolean | null; comentarios: string | null;
  firmaEvaluador: string | null; firmaCandidato: string | null;
}

function filaLarga(titulo: string, contenido: any): any[] {
  return [{ text: titulo, bold: true, fontSize: 8.5, fillColor: SHADE }, { stack: [contenido], fontSize: 8.5 }];
}

export function cedulaEvaluacionTemplate(d: CedulaPdfData): any {
  const lista = (items: string[]) => (items.length ? { ul: items, fontSize: 8.5 } : { text: 'Ninguno.', fontSize: 8.5 });
  return {
    ...baseDoc,
    pageMargins: [40, 36, 40, 40],
    content: [
      membrete(),
      { text: 'Cédula de Evaluación', bold: true, fontSize: 12, alignment: 'center', margin: [0, 0, 0, 8] },
      {
        table: {
          widths: [120, '*'],
          body: [
            filaDato('Evaluador:', d.evaluador),
            filaDato('ECE/CE:', ECE_NOMBRE),
            filaDato('Candidato:', d.candidato),
            filaDato('Estándar de Competencia:', `${d.estandarCodigo}.- ${d.estandarNombre}`),
            filaDato('Fecha:', fechaLarga(d.fecha)),
          ],
        },
        margin: [0, 0, 0, 8],
      },
      {
        table: {
          widths: [120, '*'],
          body: [
            encabezadoTabla('Resultado de la Evaluación', 2),
            filaDato('Puntaje obtenido:', `${d.puntajeObtenido ?? '—'} (mínimo requerido: ${d.puntajeMinimo ?? '—'})`),
            filaLarga('Mejores Prácticas', { text: d.mejoresPracticas || ' ' }),
            filaLarga('Áreas de Oportunidad', lista(d.areasOportunidad)),
            filaLarga('Reactivos de evaluación que no se cubrieron', lista(d.noCubiertos)),
            filaLarga('Recomendaciones', { text: d.recomendaciones || ' ' }),
            filaLarga('Incidencias', { text: d.incidencias || ' ' }),
            [
              { text: 'Juicio de Evaluación', bold: true, fontSize: 9, fillColor: SHADE },
              { text: d.juicio === 'competente' ? 'COMPETENTE' : d.juicio ? 'TODAVÍA NO COMPETENTE' : ' ', bold: true, fontSize: 10 },
            ],
          ],
        },
        margin: [0, 0, 0, 16],
      },
      {
        columns: [
          firma(d.firmaEvaluador, d.evaluador, 'Evaluador · Nombre y firma'),
          firma(d.aceptado === null ? null : d.firmaCandidato, d.candidato, 'Candidato · Nombre y firma'),
        ],
        columnGap: 20,
      },
      { text: '*SE DEBE ENTREGAR COPIA AL CANDIDATO', fontSize: 7.5, italics: true, margin: [0, 8, 0, 8] },
      opcion(d.aceptado === true, 'SÍ estoy de acuerdo con el juicio de evaluación y satisfecho con los comentarios emitidos.'),
      opcion(d.aceptado === false, 'NO estoy de acuerdo con el juicio de evaluación y satisfecho con los comentarios emitidos.'),
      { text: `Comentarios del candidato: ${d.comentarios || ''}`, fontSize: 8.5, margin: [0, 6, 0, 8] },
      { text: 'Notas:', bold: true, fontSize: 8.5 },
      {
        ul: [
          'El juicio de competencia emitido está sujeto a la ratificación del Grupo de Dictamen.',
          'El candidato realizará el trámite para la emisión del certificado sí y solo sí su juicio de competencia resulta ser Competente y es ratificado por el Grupo de Dictamen.',
        ],
        fontSize: 8,
      },
      { text: 'Contacto: ece@unipolidgo.edu.mx y 01800-288 6666', fontSize: 8, margin: [0, 6, 0, 0] },
    ],
  };
}

// ─── Constancia de participación ────────────────────────────────────────────

export interface ConstanciaData { estandarCodigo: string; estandarNombre: string; nombre: string; folio: string; fecha: string; evaluador: string }

/** Solo hace constar la participación: no expresa el juicio ni sustituye al certificado de CONOCER. */
export function constanciaParticipacionTemplate(d: ConstanciaData): any {
  return {
    ...baseDoc,
    pageMargins: [60, 40, 60, 50],
    content: [
      membrete(),
      { text: 'Constancia de participación', bold: true, fontSize: 16, alignment: 'center', margin: [0, 40, 0, 30] },
      { text: 'Se hace constar que', alignment: 'center', margin: [0, 0, 0, 10] },
      { text: d.nombre, bold: true, fontSize: 14, alignment: 'center', margin: [0, 0, 0, 10] },
      { text: 'participó en el proceso de evaluación con fines de certificación en el Estándar de Competencia', alignment: 'center', margin: [0, 0, 0, 10] },
      { text: `${d.estandarCodigo}.- ${d.estandarNombre}`, bold: true, alignment: 'center', margin: [0, 0, 0, 24] },
      { text: `Expediente: ${d.folio}`, alignment: 'center' },
      { text: `Evaluador: ${d.evaluador}`, alignment: 'center' },
      { text: `Fecha: ${fechaLarga(d.fecha)}`, alignment: 'center', margin: [0, 0, 0, 30] },
      { text: ECE_NOMBRE, bold: true, alignment: 'center', margin: [0, 0, 0, 30] },
      { text: 'Este documento no es un certificado de competencia. El certificado oficial lo emite el CONOCER y se consulta en el RENAP.', fontSize: 8.5, italics: true, alignment: 'center', color: '#555555' },
    ],
  };
}

// ─── Instrumento de Evaluación ──────────────────────────────────────────────

export interface InstrumentoGrupo {
  titulo: string; tipo: string;
  filas: { codigo: string; descripcion: string; peso: number; ahv: boolean; respuesta: boolean | null; modalidad: string | null; observaciones: string | null }[];
}
export interface InstrumentoData {
  evaluador: string; candidato: string; estandarCodigo: string; estandarNombre: string; fecha: string;
  grupos: InstrumentoGrupo[]; firmaEvaluador: string | null; firmaCandidato: string | null;
  resumen: { cumplidos: number; ahv: number; total: number; minimo: number | null; juicio: string | null };
}

/** El IEC lleva firmas en cada página: van en el pie para que se repitan solas. */
export function instrumentoEvaluacionTemplate(d: InstrumentoData): any {
  const trazo = (dataUrl: string | null) =>
    imagenFirma(dataUrl, 90, 28) ?? { text: ' ', margin: [0, 12, 0, 12] };
  return {
    ...baseDoc,
    pageMargins: [40, 36, 40, 86],
    footer: (page: number, total: number) => ({
      margin: [40, 0, 40, 0],
      stack: [
        {
          columns: [
            { stack: [trazo(d.firmaEvaluador), { text: `Evaluador: ${d.evaluador}`, fontSize: 7, alignment: 'center' }] },
            { stack: [trazo(d.firmaCandidato), { text: `Candidato: ${d.candidato}`, fontSize: 7, alignment: 'center' }] },
          ],
          columnGap: 20,
        },
        { text: `Página ${page} de ${total}`, fontSize: 7, alignment: 'right', margin: [0, 2, 0, 0] },
      ],
    }),
    content: [
      membrete(),
      { text: 'Instrumento de Evaluación', bold: true, fontSize: 12, alignment: 'center', margin: [0, 0, 0, 8] },
      {
        table: {
          widths: [120, '*'],
          body: [
            filaDato('Estándar de Competencia:', `${d.estandarCodigo}.- ${d.estandarNombre}`),
            filaDato('Evaluador:', d.evaluador),
            filaDato('Candidato:', d.candidato),
            filaDato('Fecha:', fechaLarga(d.fecha)),
          ],
        },
        margin: [0, 0, 0, 10],
      },
      ...d.grupos.map((g) => ({
        table: {
          headerRows: 2,
          dontBreakRows: true,
          widths: [46, '*', 30, 22, 22],
          body: [
            encabezadoTabla(g.titulo, 5),
            ['Reactivo', 'Descripción', 'Peso', 'Sí', 'No'].map((t) => ({ text: t, bold: true, fontSize: 8 })),
            ...g.filas.map((r) => [
              { text: r.codigo, fontSize: 7.5 },
              {
                stack: [
                  { text: r.descripcion, fontSize: 8 },
                  ...(r.modalidad ? [{ text: `Aplicado por ${r.modalidad === 'cuestionario' ? 'cuestionario' : 'observación'}`, fontSize: 7, italics: true }] : []),
                  ...(r.observaciones ? [{ text: `Obs.: ${r.observaciones}`, fontSize: 7, italics: true }] : []),
                ],
              },
              { text: r.ahv ? `-${r.peso}*` : String(r.peso), fontSize: 8, alignment: 'center' },
              { text: r.respuesta === true ? 'X' : '', fontSize: 8, alignment: 'center', bold: true },
              { text: r.respuesta === false ? 'X' : '', fontSize: 8, alignment: 'center', bold: true },
            ]),
          ],
        },
        margin: [0, 0, 0, 10],
      })),
      { text: '* Actitud, hábito o valor: vale 0 si se cumple y resta su peso si no se cumple.', fontSize: 7.5, italics: true, margin: [0, 0, 0, 10] },
      {
        table: {
          widths: ['*', 70],
          dontBreakRows: true,
          body: [
            encabezadoTabla('Cuantificación de los pesos relativos', 2),
            [{ text: '1. Peso obtenido de los reactivos cumplidos', fontSize: 8.5 }, { text: String(d.resumen.cumplidos), fontSize: 8.5, alignment: 'right' }],
            [{ text: '2. Peso de las actitudes, hábitos y valores que no se presentaron', fontSize: 8.5 }, { text: String(d.resumen.ahv), fontSize: 8.5, alignment: 'right' }],
            [{ text: '3. Total (1 menos 2)', fontSize: 8.5, bold: true }, { text: String(d.resumen.total), fontSize: 8.5, bold: true, alignment: 'right' }],
          ],
        },
        margin: [0, 0, 0, 10],
        unbreakable: true,
      },
      {
        stack: [
          { text: 'Juicio de competencia', bold: true, fontSize: 9, margin: [0, 0, 0, 4] },
          { text: `Competente: suma igual o mayor a ${d.resumen.minimo ?? '—'} y al menos un reactivo cumplido por cada criterio de evaluación.`, fontSize: 8 },
          opcion(d.resumen.juicio === 'competente', 'COMPETENTE'),
          opcion(d.resumen.juicio === 'aun_no_competente', 'TODAVÍA NO COMPETENTE'),
        ],
        unbreakable: true,
      },
    ],
  };
}

// ─── Encuestas de satisfacción ──────────────────────────────

/** Escala del formato, con la carita del documento de la ECE. */
const ESCALA_ENCUESTA = [
  { valor: '1', texto: 'Totalmente en desacuerdo', cara: 'cara-1.png' },
  { valor: '2', texto: 'Parcialmente en desacuerdo', cara: 'cara-2.png' },
  { valor: '3', texto: 'De acuerdo', cara: 'cara-3.png' },
  { valor: '4', texto: 'Muy de acuerdo', cara: 'cara-4.png' },
];

export interface EncuestaData {
  titulo: string;
  estandarCodigo: string;
  estandarNombre: string;
  nombre: string;
  fecha?: string | null;
  firma?: string | null;
  preguntas: { texto: string; respuesta?: string | null }[];
}

export function encuestaTemplate(d: EncuestaData): any {
  const encabezado = [
    { text: 'Pregunta', bold: true, fontSize: 8.5, alignment: 'center', margin: [0, 18, 0, 0], fillColor: SHADE },
    ...ESCALA_ENCUESTA.map((e) => ({
      stack: [
        { ...logo(path.join(ASSETS_DIR, e.cara), 26, 26), alignment: 'center' },
        { text: e.texto, fontSize: 7, bold: true, alignment: 'center', margin: [0, 2, 0, 0] },
      ],
      fillColor: SHADE,
    })),
  ];
  const filas = d.preguntas.map((p, i) => [
    { text: `${i + 1}. ${p.texto}`, fontSize: 9 },
    ...ESCALA_ENCUESTA.map((e) => ({
      text: p.respuesta === e.valor ? 'X' : ' ', bold: true, fontSize: 12, alignment: 'center', margin: [0, 4, 0, 0],
    })),
  ]);
  return {
    ...baseDoc,
    pageMargins: [50, 36, 50, 40],
    content: [
      membrete(),
      { text: d.titulo, bold: true, fontSize: 12, alignment: 'center', margin: [0, 0, 0, 3] },
      { text: 'SU OPINIÓN ES MUY IMPORTANTE', bold: true, fontSize: 9, alignment: 'center', margin: [0, 0, 0, 8] },
      {
        table: {
          widths: [90, '*'],
          body: [
            filaDato('Candidato', d.nombre),
            filaDato('Estándar', `${d.estandarCodigo} ${d.estandarNombre}`.trim()),
            filaDato('Fecha', fechaLarga(d.fecha)),
          ],
        },
        margin: [0, 0, 0, 10],
      },
      { table: { headerRows: 1, dontBreakRows: true, widths: ['*', 58, 58, 58, 58], body: [encabezado, ...filas] }, margin: [0, 0, 0, 16] },
      firma(d.firma, d.nombre, 'Firma del candidato'),
    ],
  };
}

// ─── Constancia de certificación (la que verifica /verificar) ──────────────

export interface CertificadoPdfData {
  nombre: string; estandarCodigo: string; estandarNombre: string; folio: string;
  folioConocer: string | null; emitido: string; vigencia: string | null; qr: string | null; url: string;
}

/** Hace constar el resultado del proceso; el certificado oficial lo emite CONOCER y se consulta en el RENAP. */
export function certificadoTemplate(d: CertificadoPdfData): any {
  return {
    ...baseDoc,
    pageOrientation: 'landscape',
    pageMargins: [60, 40, 60, 40],
    content: [
      membrete(),
      { text: 'CONSTANCIA DE CERTIFICACIÓN', fontSize: 22, bold: true, alignment: 'center', color: '#0f172a', margin: [0, 14, 0, 0] },
      { text: 'Se hace constar que', fontSize: 12, alignment: 'center', color: '#334155', margin: [0, 18, 0, 6] },
      { text: d.nombre, fontSize: 24, bold: true, alignment: 'center', color: '#0a2a5c' },
      { text: 'concluyó su proceso de evaluación y certificación en el Estándar de Competencia', fontSize: 12, alignment: 'center', color: '#334155', margin: [0, 14, 0, 6] },
      { text: `${d.estandarCodigo} · ${d.estandarNombre}`, fontSize: 16, bold: true, alignment: 'center', color: '#0f172a' },
      {
        margin: [0, 26, 0, 0],
        columns: [
          {
            width: '*',
            stack: [
              { text: `Folio: ${d.folio}`, bold: true },
              ...(d.folioConocer ? [{ text: `Folio del certificado CONOCER: ${d.folioConocer}`, margin: [0, 4, 0, 0] }] : []),
              { text: `Emitida el ${fechaLarga(d.emitido)}`, margin: [0, 4, 0, 0] },
              ...(d.vigencia ? [{ text: `Vigente hasta el ${fechaLarga(d.vigencia)}`, margin: [0, 4, 0, 0] }] : []),
              { text: ECE_NOMBRE, bold: true, margin: [0, 12, 0, 0] },
              { text: `Verifícala en ${d.url}`, fontSize: 8, color: '#475569', margin: [0, 10, 0, 0] },
              { text: 'Constancia interna del proceso. El certificado oficial lo emite el CONOCER y se consulta en el RENAP.', fontSize: 8, italics: true, color: '#475569', margin: [0, 4, 0, 0] },
            ],
          },
          ...(d.qr?.startsWith('data:image') ? [{ width: 110, image: d.qr, fit: [110, 110] }] : []),
        ],
      },
    ],
  };
}
