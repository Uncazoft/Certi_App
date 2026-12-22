/**
 * Motor de turno: dado el estado de un expediente, dice qué se puede hacer
 * ahora y a quién le toca. Es la base de la pestaña Inicio de cada rol.
 *
 * Función pura, sin base de datos: quien la llama junta los datos (en lote)
 * y aquí solo se aplican las reglas. Las reglas copian las validaciones de
 * StagesService, DictamenService y CertificatesService; si una de esas
 * cambia, este archivo debe cambiar con ella.
 *
 * Devuelve una LISTA de pasos y no uno solo porque en algunas etapas actúan
 * dos personas a la vez (en evidencias el candidato sube y el evaluador
 * valida). Cada Inicio filtra los pasos de su rol; si no hay ninguno, ese
 * rol está "esperando".
 */

export type ActorTurno = 'CANDIDATO' | 'EVALUADOR' | 'ADMIN';
export type EstadoTurno = 'en_curso' | 'terminado' | 'cancelado';

export interface EtapaTurno {
  stage_code: string;
  stage_order: number;
  status: string; // pending | in_progress | completed
  /** Ya resuelto por quien llama: Derechos siempre es true. */
  candidate_access: boolean;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface DatosTurno {
  /** certification_processes.status */
  estadoProceso: string;
  derechosAceptados: boolean;
  diagnostico: {
    modalidad: 'presencial' | 'en_linea' | null;
    /** en línea: el candidato envió sus respuestas (data.submitted_at). */
    respuestasEnviadas: boolean;
    /** presencial: hay foto del examen (evidencia tipo 'diagnostico'). */
    fotoSubida: boolean;
    /** presencial: firma digital del candidato o firma en papel registrada. */
    firmaCandidato: boolean;
    resultado: string | null;
    decision: string | null; // participar | curso_taller
  };
  cartaFirmada: boolean;
  plan: 'borrador' | 'propuesto' | 'aprobado' | null;
  evidencias: {
    porValidar: number;
    productosFaltantes: number;
    /** El estándar tiene reactivos vigentes en su instrumento. */
    instrumentoConfigurado: boolean;
    reactivosFaltantes: number;
  };
  precalificacion: boolean;
  juicio: 'competente' | 'aun_no_competente' | null;
  resultados: { presentados: boolean; respondidos: boolean; /** false = el candidato no está conforme. */ conforme?: boolean | null };
  /** Dictamen vigente. */
  dictamen: 'ratificado' | 'no_ratificado' | null;
  tramite: {
    status: string; // pendiente | aprobada | rechazada | cancelada | completada
    tramite_estado: string | null; // pendiente | enviado_ece | solicitado_conocer | expedido | entregado
    preferenciasElegidas: boolean;
  } | null;
  encuestaProcesoContestada: boolean;
}

export interface PasoTurno {
  actor: ActorTurno;
  etapa: string;
  /** Lo que hay que hacer, dicho a quien lo hace: "Firma tu carta…" / "Validar…". */
  accion: string;
  detalle?: string;
}

export interface ResultadoTurno {
  estado: EstadoTurno;
  /** Etapa donde está el expediente (la primera sin completar). */
  etapaActual: string | null;
  pasos: PasoTurno[];
  /** Desde cuándo está en esta etapa: dato informativo, no un plazo. */
  desde: string | null;
}

/** Nombres de etapa, los mismos del expediente. */
export const NOMBRE_ETAPA: Record<string, string> = {
  DERECHOS_OBLIGACIONES: 'Derechos y obligaciones',
  DIAGNOSTICO: 'Diagnóstico',
  CARTA_COMPROMISO: 'Carta de solicitud de interés',
  PREPARACION_EVALUACION: 'Preparación de la evaluación',
  RECOPILACION_EVIDENCIAS: 'Examen y evidencias',
  EMISION_JUICIO: 'Emisión de juicio',
  PRESENTACION_RESULTADOS: 'Presentación de resultados',
  RATIFICACION_DICTAMEN: 'Ratificación del juicio',
  TRAMITE_CERTIFICADO: 'Trámite de certificado',
  ENCUESTA_PROCESO_CERTIFICACION: 'Encuesta del proceso de certificación',
};

/** Siguiente paso del trámite de CONOCER, como lo nombra el admin. */
const SIGUIENTE_TRAMITE: Record<string, string> = {
  enviado_ece: 'Registrar la solicitud a CONOCER',
  solicitado_conocer: 'Registrar el certificado expedido',
  expedido: 'Registrar la entrega del certificado',
};

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** Pasos de una etapa sin tomar en cuenta si el candidato la tiene habilitada. */
function pasosDeEtapa(codigo: string, d: DatosTurno): PasoTurno[] {
  const p = (actor: ActorTurno, accion: string, detalle?: string): PasoTurno =>
    ({ actor, etapa: codigo, accion, ...(detalle ? { detalle } : {}) });

  switch (codigo) {
    case 'DERECHOS_OBLIGACIONES':
      return [p('CANDIDATO', 'Lee y acepta tus derechos y obligaciones')];

    case 'DIAGNOSTICO': {
      const dg = d.diagnostico;
      if (!dg.modalidad) return [p('EVALUADOR', 'Elegir la modalidad del diagnóstico')];
      if (dg.modalidad === 'en_linea' && !dg.respuestasEnviadas) {
        return [p('CANDIDATO', 'Responde tu examen diagnóstico en línea')];
      }
      if (dg.modalidad === 'presencial' && !dg.firmaCandidato) {
        // El evaluador también puede registrar la firma en papel desde el expediente.
        return [p('CANDIDATO', dg.fotoSubida ? 'Firma tu examen diagnóstico' : 'Sube la foto de tu examen diagnóstico y fírmalo')];
      }
      return [p('EVALUADOR', 'Concluir el diagnóstico', 'Registra el resultado y la decisión del candidato.')];
    }

    case 'CARTA_COMPROMISO':
      if (d.diagnostico.decision === 'curso_taller') {
        return [p('EVALUADOR', 'Actualizar la decisión del diagnóstico', 'El candidato eligió tomar un curso-taller; no puede firmar la carta.')];
      }
      return [p('CANDIDATO', 'Firma tu carta de solicitud de interés')];

    case 'PREPARACION_EVALUACION':
      if (d.plan === 'propuesto') return [p('CANDIDATO', 'Revisa y acepta tu plan de evaluación')];
      if (d.plan === 'aprobado') return []; // La etapa se completa al aceptarlo.
      return [p('EVALUADOR', d.plan === 'borrador' ? 'Terminar y enviar el plan de evaluación' : 'Preparar el plan de evaluación')];

    case 'RECOPILACION_EVIDENCIAS': {
      const e = d.evidencias;
      const pasos: PasoTurno[] = [];
      if (e.productosFaltantes > 0) {
        pasos.push(p('CANDIDATO', 'Entrega tus productos', `${plural(e.productosFaltantes, 'producto pendiente', 'productos pendientes')}.`));
      }
      if (e.porValidar > 0) {
        pasos.push(p('EVALUADOR', 'Validar evidencias', `${plural(e.porValidar, 'evidencia por validar', 'evidencias por validar')}.`));
      }
      // Sin nada pendiente, solo falta cerrar.
      if (!pasos.length) pasos.push(p('EVALUADOR', 'Cerrar la recopilación de evidencias'));
      return pasos;
    }

    case 'EMISION_JUICIO': {
      const e = d.evidencias;
      if (!d.precalificacion && !e.instrumentoConfigurado) {
        return [p('ADMIN', 'Capturar el instrumento de evaluación del estándar', 'Sin instrumento no se puede calificar.')];
      }
      if (!d.precalificacion && e.reactivosFaltantes > 0) {
        return [p('EVALUADOR', 'Evaluar el instrumento', `${plural(e.reactivosFaltantes, 'reactivo por contestar', 'reactivos por contestar')}.`)];
      }
      return [p('EVALUADOR', d.precalificacion ? 'Emitir el juicio de competencia' : 'Emitir la pre-calificación')];
    }

    case 'PRESENTACION_RESULTADOS':
      if (!d.resultados.presentados) return [p('EVALUADOR', 'Presentar los resultados al candidato')];
      if (!d.resultados.respondidos) return [p('CANDIDATO', 'Revisa tus resultados y responde')];
      return [];

    case 'RATIFICACION_DICTAMEN':
      if (d.dictamen === 'no_ratificado') {
        return [p('ADMIN', 'Reponer el proceso', 'El juicio no se ratificó: asigna otro evaluador.')];
      }
      // QA-0183: la inconformidad del candidato se ve desde la bandeja del inicio.
      if (d.resultados.conforme === false) {
        return [p('ADMIN', 'Ratificar el juicio (candidato no conforme)', 'Revisa su inconformidad antes de ratificar.')];
      }
      return [p('ADMIN', 'Ratificar el juicio')];

    case 'TRAMITE_CERTIFICADO': {
      const t = d.tramite;
      if (!t || ['rechazada', 'cancelada'].includes(t.status)) return [p('ADMIN', 'Iniciar el trámite de certificado')];
      const pasos: PasoTurno[] = [];
      if (!t.preferenciasElegidas && t.tramite_estado !== 'entregado') {
        pasos.push(p('CANDIDATO', 'Elige cómo quieres recibir tu certificado'));
      }
      if (t.status === 'pendiente') pasos.push(p('ADMIN', 'Revisar la solicitud de certificado'));
      else if (t.tramite_estado && SIGUIENTE_TRAMITE[t.tramite_estado]) pasos.push(p('ADMIN', SIGUIENTE_TRAMITE[t.tramite_estado]));
      return pasos;
    }

    case 'ENCUESTA_PROCESO_CERTIFICACION':
      return [p('CANDIDATO', 'Contesta la encuesta del proceso de certificación')];

    default:
      return [];
  }
}

/**
 * Qué se puede hacer ahora en este expediente y quién lo hace.
 * `etapas` son las etapas activas del expediente (sin las fusionadas).
 */
export function calcularTurno(etapas: EtapaTurno[], d: DatosTurno): ResultadoTurno {
  if (d.estadoProceso === 'CANCELADO') return { estado: 'cancelado', etapaActual: null, pasos: [], desde: null };
  if (d.estadoProceso === 'CIERRE') return { estado: 'terminado', etapaActual: null, pasos: [], desde: null };

  const ordenadas = [...etapas].sort((a, b) => a.stage_order - b.stage_order);
  // "Aún no competente" ratificado termina aquí: no hay certificado que tramitar.
  const sinCertificado = d.juicio === 'aun_no_competente' && d.dictamen === 'ratificado';
  const actual = ordenadas.find((e) => e.status !== 'completed'
    && !(sinCertificado && ['TRAMITE_CERTIFICADO', 'ENCUESTA_PROCESO_CERTIFICACION'].includes(e.stage_code)));
  if (!actual) return { estado: 'terminado', etapaActual: null, pasos: [], desde: null };

  const anterior = ordenadas.filter((e) => e.stage_order < actual.stage_order && e.completed_at).pop();
  const desde = actual.started_at ?? anterior?.completed_at ?? null;

  // Si al candidato le toca algo en una etapa que no tiene habilitada, el
  // paso real es del evaluador: habilitársela.
  const pasos = pasosDeEtapa(actual.stage_code, d).map((paso): PasoTurno =>
    paso.actor === 'CANDIDATO' && !actual.candidate_access
      ? {
          actor: 'EVALUADOR', etapa: paso.etapa,
          accion: `Habilitar «${NOMBRE_ETAPA[paso.etapa] ?? paso.etapa}» al candidato`,
          detalle: `Al habilitarla, al candidato le toca: «${paso.accion}».`,
        }
      : paso);

  // Dos pasos de "habilitar" iguales se juntan en uno.
  const unicos = pasos.filter((p, i) => pasos.findIndex((q) => q.actor === p.actor && q.accion === p.accion) === i);
  return { estado: 'en_curso', etapaActual: actual.stage_code, pasos: unicos, desde };
}

/** Pasos que le tocan a un rol. SUPER_ADMIN actúa como ADMIN. */
export function pasosDe(rol: string, turno: ResultadoTurno): PasoTurno[] {
  const actor: ActorTurno | null = rol === 'SUPER_ADMIN' || rol === 'ADMIN' ? 'ADMIN'
    : rol === 'EVALUADOR' ? 'EVALUADOR' : rol === 'CANDIDATO' ? 'CANDIDATO' : null;
  return actor ? turno.pasos.filter((p) => p.actor === actor) : [];
}

// ════════════════════════════════════════════════════════════════════════
//  RUTA DEL CANDIDATO
//  Cada etapa con su estado y, si no puede entrar o no le toca, el motivo en
//  palabras (como las restricciones de acceso de Moodle). Sale del mismo
//  motor de turno: no se configura a mano.
// ════════════════════════════════════════════════════════════════════════

export type EstadoRuta = 'hecha' | 'te_toca' | 'en_espera' | 'bloqueada' | 'pendiente';

export interface EtapaRuta {
  codigo: string;
  nombre: string;
  estado: EstadoRuta;
  /** Por qué está cerrada o qué falta, dicho al candidato; null si no hace falta. */
  motivo: string | null;
}

const QUIEN: Record<ActorTurno, string> = { CANDIDATO: 'ti', EVALUADOR: 'tu evaluador', ADMIN: 'la administración' };
const minuscula = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function rutaDelCandidato(etapas: EtapaTurno[], turno: ResultadoTurno): EtapaRuta[] {
  const ordenadas = [...etapas].sort((a, b) => a.stage_order - b.stage_order);
  const actual = ordenadas.find((e) => e.stage_code === turno.etapaActual);

  return ordenadas.map((e): EtapaRuta => {
    const nombre = NOMBRE_ETAPA[e.stage_code] ?? e.stage_code;
    const r = (estado: EstadoRuta, motivo: string | null = null): EtapaRuta => ({ codigo: e.stage_code, nombre, estado, motivo });

    if (e.status === 'completed') return r('hecha');
    if (turno.estado === 'cancelado') return r('bloqueada', 'Tu proceso fue cancelado.');
    if (turno.estado === 'terminado' || !actual) return r('pendiente', 'No aplica en tu proceso.');

    if (e.stage_code === actual.stage_code) {
      const mios = turno.pasos.filter((p) => p.actor === 'CANDIDATO');
      if (mios.length) return r('te_toca', mios.map((p) => p.accion).join('; ') + '.');
      if (!e.candidate_access) return r('bloqueada', 'Se abre cuando tu evaluador te la habilite.');
      const otro = turno.pasos[0];
      return r('en_espera', otro ? `Ahora le toca a ${QUIEN[otro.actor]}: ${minuscula(otro.accion)}.` : null);
    }

    const despues = `Se abre cuando se complete «${NOMBRE_ETAPA[actual.stage_code] ?? actual.stage_code}».`;
    return e.candidate_access ? r('pendiente', despues) : r('bloqueada', despues);
  });
}
