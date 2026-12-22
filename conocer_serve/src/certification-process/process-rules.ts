/**
 * Reglas puras del proceso de certificación, tomadas de los formatos de la
 * ECE. Sin dependencias para poder probarlas sin base de datos.
 */

/** Cambios de estado permitidos para certification_processes.status. */
export const PROCESS_TRANSITIONS: Record<string, string[]> = {
  PREPARACION: ['DIAGNOSTICO', 'EVALUACION', 'DICTAMEN', 'AUN_NO_COMPETENTE', 'CANCELADO'],
  DIAGNOSTICO: ['EVALUACION', 'DICTAMEN', 'AUN_NO_COMPETENTE', 'CANCELADO'],
  EVALUACION: ['DICTAMEN', 'AUN_NO_COMPETENTE', 'CANCELADO'],
  // DIAGNOSTICO desde aquí abajo = reposición por un juicio no ratificado.
  DICTAMEN: ['RESULTADOS', 'DIAGNOSTICO', 'CANCELADO'],
  RESULTADOS: ['TRAMITE', 'DIAGNOSTICO', 'CANCELADO'],
  AUN_NO_COMPETENTE: ['DIAGNOSTICO', 'CANCELADO'],
  TRAMITE: ['EMISION', 'CANCELADO'],
  EMISION: ['CIERRE'],
  CIERRE: [],
  CANCELADO: [],
};

export function canTransition(from: string, to: string): boolean {
  return from === to || (PROCESS_TRANSITIONS[from] ?? []).includes(to);
}

/** Seguimiento del certificado oficial, en orden. No depende de fechas ni plazos. */
export const TRAMITE_ESTADOS = ['pendiente', 'enviado_ece', 'solicitado_conocer', 'expedido', 'entregado'] as const;
export type TramiteEstado = (typeof TRAMITE_ESTADOS)[number];

/** Solo se avanza al estado siguiente del trámite. */
export function isNextTramite(from: string, to: string): boolean {
  return TRAMITE_ESTADOS.indexOf(from as TramiteEstado) + 1 === TRAMITE_ESTADOS.indexOf(to as TramiteEstado)
    && TRAMITE_ESTADOS.indexOf(to as TramiteEstado) > 0;
}

/**
 * Escala del diagnóstico. Los formatos usan dos nombres para los mismos tres
 * niveles: la Evaluación Diagnóstica (por aciertos) y la Carta de diagnóstico.
 */
export const DIAGNOSTICO_NIVELES = [
  { resultado: 'Excelente', carta: 'Favorable', sugerencia: 'Se sugiere continuar con el proceso de certificación', min: 9 },
  { resultado: 'Se recomienda alineación', carta: 'Suficiente', sugerencia: 'Se sugiere alinear algunos conocimientos previos a la certificación', min: 7 },
  { resultado: 'Se recomienda capacitación', carta: 'Bajo', sugerencia: 'Se sugiere tomar capacitación previo a la certificación', min: 0 },
] as const;

/** Nivel sugerido para una calificación de 0 a 10. El evaluador tiene la última palabra. */
export function nivelPorCalificacion(calificacion: number) {
  return DIAGNOSTICO_NIVELES.find((n) => calificacion >= n.min) ?? DIAGNOSTICO_NIVELES[2];
}

export function nivelPorResultado(resultado: string | null | undefined) {
  return DIAGNOSTICO_NIVELES.find((n) => n.resultado === resultado || n.carta === resultado) ?? null;
}

/** Situación emergente = criterio R…: se evalúa por observación o por cuestionario (IEC). */
export function esSituacionEmergente(criterio: string | null | undefined): boolean {
  return /^R\d/i.test((criterio ?? '').trim());
}

/** Firma dibujada en el recuadro: PNG en base64 y de tamaño razonable (no una imagen cualquiera). */
export function esFirmaDibujada(firma: unknown): firma is string {
  return typeof firma === 'string' && firma.length < 400_000 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(firma);
}

/** Documentos que el candidato firma por separado, cada uno con su propio trazo. */
export type DocumentoFirmado = 'carta_diagnostico' | 'plan' | 'instrumento' | 'cedula';

/** Una firma del candidato: el trazo y cuándo y desde dónde lo hizo (respaldo de que firmó ese documento). */
export interface FirmaCandidato { trazo: string; firmado_at: string; ip: string | null; dispositivo: string | null }

/** Suma días hábiles (lun–vie) a una fecha YYYY-MM-DD. */
export function sumarDiasHabiles(fecha: string, dias: number): string {
  const d = new Date(fecha + 'T00:00:00Z');
  while (dias > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dias--;
  }
  return d.toISOString().slice(0, 10);
}

/**
 * QA-0104/0028/0029: fechas del plan coherentes. La fecha final no va antes de la
 * evaluación y los resultados se presentan entre la evaluación y 5 días hábiles después.
 */
export function errorFechasPlan(evaluacion?: string, final?: string, presentacion?: string): string | null {
  if (!evaluacion) return null;
  const ev = evaluacion.slice(0, 10);
  if (final && final.slice(0, 10) < ev) return 'La fecha final no puede ser anterior a la fecha de evaluación.';
  if (presentacion) {
    const p = presentacion.slice(0, 10);
    if (p < ev) return 'La presentación de resultados no puede ser antes de la evaluación.';
    if (p > sumarDiasHabiles(ev, 5)) return 'La presentación de resultados no puede ser mayor a cinco días hábiles posterior a la evaluación.';
  }
  return null;
}

/** QA-0195: el juicio se emite el día de la evaluación acordada en el plan o después. */
export function errorJuicioAntesDeEvaluacion(evaluacion: string | null | undefined, hoy: string): string | null {
  const ev = evaluacion?.slice(0, 10);
  if (!ev || ev <= hoy) return null;
  const [a, m, d] = ev.split('-');
  return `La evaluación está acordada para el ${d}/${m}/${a}; el juicio se emite a partir de ese día.`;
}

/** Fecha y firma que piden los formatos de encuesta. Devuelve el error, o null si son válidas. */
export function errorFirmaEncuesta(firma: string | undefined, fecha: string | undefined, hoy: string): string | null {
  if (!firma?.startsWith('data:image')) return 'Firma la encuesta antes de enviarla.';
  if (fecha && fecha.slice(0, 10) > hoy) return 'La fecha de la encuesta no puede ser futura.';
  return null;
}

export interface EncuestaGuardada {
  responses: unknown; fecha_respuesta: string | null; firma: string | null; history?: unknown[] | null;
}

/** Corrección de encuesta: la versión anterior pasa al historial y el permiso se apaga. */
export function aplicarCorreccion(
  previa: EncuestaGuardada,
  nueva: { responses: Record<string, unknown>; fecha_respuesta: string; firma: string },
  userId: string,
  ahora: string,
) {
  return {
    responses: nueva.responses,
    fecha_respuesta: nueva.fecha_respuesta,
    firma: nueva.firma,
    edit_enabled: false,
    history: [
      ...(previa.history ?? []),
      { responses: previa.responses, fecha_respuesta: previa.fecha_respuesta, firma: previa.firma, replaced_at: ahora, replaced_by: userId },
    ],
  };
}

export interface ReactivoCalculo {
  criterio: string;
  peso: number;
  es_actitud_valor: boolean;
  respuesta: boolean | null;
}

/**
 * Regla del IEC (sección VI): COMPETENTE = suma de pesos ≥ mínimo Y al menos un
 * reactivo cumplido por CADA criterio de evaluación. Actitud/hábito/valor vale
 * 0 si se cumple y resta su peso si no. Sin todos los reactivos contestados, o
 * sin mínimo capturado, no hay sugerencia.
 */
export function calcularJuicio(reactivos: ReactivoCalculo[], minimo: number | null) {
  const puntajeDe = (r: ReactivoCalculo) =>
    r.es_actitud_valor ? (r.respuesta === false ? -r.peso : 0) : (r.respuesta === true ? r.peso : 0);
  const obtenido = reactivos.reduce((s, r) => s + puntajeDe(r), 0);
  const criterios = [...new Set(reactivos.map((r) => r.criterio))];
  const sinCubrir = criterios.filter((c) => !reactivos.some((r) => r.criterio === c && r.respuesta === true));
  const completo = reactivos.length > 0 && reactivos.every((r) => r.respuesta !== null);
  let juicio: 'competente' | 'aun_no_competente' | null = null;
  if (completo && minimo != null) {
    juicio = obtenido >= minimo && sinCubrir.length === 0 ? 'competente' : 'aun_no_competente';
  }
  return { obtenido, criterios, sinCubrir, completo, juicio, puntajeDe };
}

export interface PreguntaBateria {
  orden: number;
  enunciado: string;
  opciones: { id: string; texto: string }[];
  correcta: string;
}

/** Aciertos de una batería. Solo orientan al evaluador: el IEC no fija un número de aciertos. */
export function calcularAciertos(preguntas: PreguntaBateria[], recibidas: Record<string, string>) {
  const respuestas: Record<string, string> = {};
  const invalidas: string[] = [];
  let aciertos = 0;
  for (const [orden, opcion] of Object.entries(recibidas)) {
    const pregunta = preguntas.find((p) => String(p.orden) === orden);
    if (!pregunta || !pregunta.opciones.some((o) => o.id === opcion)) { invalidas.push(orden); continue; }
    respuestas[orden] = opcion;
    if (pregunta.correcta === opcion) aciertos++;
  }
  return { respuestas, aciertos, invalidas };
}

/** Criterio de evaluación del código de reactivo: "1.1/5-D1E1" → "D1E1". */
export function criterioDe(codigo: string): string {
  const idx = codigo.lastIndexOf('-');
  return (idx >= 0 ? codigo.slice(idx + 1) : codigo).trim();
}

/**
 * ¿El candidato ve esta etapa? Derechos y obligaciones siempre. Con grupo
 * (modo grupo) manda solo lo que el evaluador abrió para todo el grupo; sin
 * grupo, el permiso de ese expediente.
 */
export function accesoEtapa(stageCode: string, enGrupo: boolean, etapasDelGrupo: readonly string[], permisoIndividual: boolean): boolean {
  if (stageCode === 'DERECHOS_OBLIGACIONES') return true;
  return enGrupo ? etapasDelGrupo.includes(stageCode) : permisoIndividual;
}
