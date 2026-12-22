import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { apiErrorMessage } from '../utils/api-error';

import { IntentosService } from './intentos';

import { HttpContext } from '@angular/common/http';

export interface Readiness { ready: boolean; missing: string[] }

export type DiagnosticQuestionType = 'opcion_multiple' | 'abierta' | 'unir_reactivos';

export interface DiagnosticQuestion {
  id: string;
  estandar_id: string;
  type: DiagnosticQuestionType;
  prompt: string;
  options: Array<{ id: string; text?: string; left?: string; right?: string }>;
  correct_option_id: string | null;
  order_index: number;
  points: number;
}

export interface DiagnosticMatchAnswer { right_id: string; selected_left_id: string }

export interface DiagnosticAnswer {
  question_id: string;
  selected_option_id?: string;
  text?: string;
  matches?: DiagnosticMatchAnswer[];
  correct?: boolean | null;
  hits?: number;
  total?: number;
}

export interface ReactivoRow {
  id: string;
  process_id: string;
  reactivo_id: string;
  respuesta: boolean | null;
  observaciones: string | null;
  modalidad?: ReactivoModalidad | null;
  evaluated_by: string | null;
  evaluated_at: string | null;
  /** Preguntas de la batería de este reactivo (0 si no tiene). */
  bateria_total?: number;
  reactivos?: {
    id: string; codigo_reactivo: string; descripcion: string; peso: number;
    es_actitud_valor: boolean; orden: number; criterio?: string | null;
    guias_observacion?: {
      id: string; titulo: string; orden: number; instrucciones: string | null; vigente: boolean;
      tipo?: InstrumentoTipo; producto?: string | null; elemento?: number | null;
    } | null;
  } | null;
}

export type InstrumentoTipo = 'guia_observacion' | 'lista_cotejo' | 'cuestionario';
/** Situación emergente: se evalúa por observación si ocurre, o por el cuestionario si no. */
export type ReactivoModalidad = 'observacion' | 'cuestionario';
export type PdfFormato = 'carta-diagnostico' | 'carta-interes' | 'plan' | 'cedula' | 'instrumento' | 'constancia-participacion' | 'encuesta-evaluacion' | 'encuesta-certificacion';
export type DocumentoFirmado = 'derechos' | 'diagnostico' | 'carta' | 'plan';

export interface DerechosDocumento {
  version: string; titulo: string; introduccion: string; derechos: string[]; obligaciones: string[]; aceptacion: string;
}
export interface DerechosEstado {
  accepted: boolean; accepted_at?: string | null; content: Record<string, unknown>; documento?: DerechosDocumento;
}

export interface BateriaPregunta { orden: number; enunciado: string; opciones: { id: string; texto: string }[]; correcta: string }
export interface BateriaAplicada { preguntas: BateriaPregunta[]; respuestas: Record<string, string>; aciertos: number; total: number }

export interface CorreccionReactivo {
  reactivo_id: string; codigo: string | null; motivo: string; corrected_at: string;
  antes: { respuesta: boolean | null; observaciones: string | null };
  despues: { respuesta: boolean | null; observaciones: string | null };
}
export interface Precalificacion {
  id: string; puntaje_obtenido: number; puntaje_minimo: number | null; juicio_sugerido: 'competente' | 'aun_no_competente' | null;
  criterios_total: number; criterios_cubiertos: number; correcciones: CorreccionReactivo[]; issued_at: string;
}

export interface ArchivosCandidato {
  documentos: { id: string; type: string; file_name: string; status: string; uploaded_at: string }[];
  ficha: { id: string; status: string; estandar_codigo: string; estandar_nombre: string; submitted_at: string | null } | null;
}

export interface PlanActividad { tipo: 'desempeno' | 'producto' | 'conocimiento' | 'ahv' | 'emergente'; descripcion: string; fecha: string }
export interface PlanRequerimiento { cantidad: string; requerimiento: string }
export interface SurveyQuestion { key: string; label: string; type: string }
export interface SurveyResponse {
  id: string; responses: Record<string, string>; fecha_respuesta: string | null;
  edit_enabled?: boolean; history?: unknown[];
  survey_definitions?: { code: string; name: string } | null;
}
export interface SurveyDefinition { code: string; name: string; description: string | null; questions: SurveyQuestion[] }

export interface Dictamen {
  id?: string; decision: 'ratificado' | 'no_ratificado'; notas?: string | null; decided_at: string;
  evaluator_id?: string; judgment_result?: string; vigente?: boolean;
}
export interface DictamenPendiente {
  id: string; folio: string; status: string;
  participant_accepted: boolean | null; judgment_result: string | null;
  /** No ratificado: sigue en la bandeja hasta reponerse con otro evaluador. */
  pendiente_reposicion?: boolean;
  estandares: { codigo: string; nombre: string } | null;
  participants: { full_name: string; email: string } | null;
  users: { full_name: string } | null;
}

/** Producto que pide el EC (lista de cotejo) y su estado de entrega en este proceso. */
export interface RequiredProduct {
  guia_id: string;
  titulo: string;
  producto: string;
  elemento: number | null;
  instrucciones: string | null;
  entregado: boolean;
  validado: boolean;
  pendiente: boolean;
  evidencias: { id: string; guia_id: string; status: string; file_name: string; created_at: string; uploaded_by?: string | null; notes?: string | null }[];
}

export interface CedulaReactivo {
  reactivo_id: string; codigo: string; criterio: string; descripcion: string; peso: number;
  es_actitud_valor: boolean; instrumento: string; tipo: InstrumentoTipo; respuesta: boolean | null;
  observaciones: string | null; puntaje: number;
}

/** Resultado del instrumento con las reglas del IEC (puntaje, penalización AHV, cobertura de criterios). */
export interface CedulaCalculada {
  puntaje_maximo: number;
  puntaje_minimo: number | null;
  puntaje_obtenido: number;
  penalizacion_ahv: number;
  reactivos_total: number;
  reactivos_contestados: number;
  reactivos_cumplidos: number;
  criterios_total: number;
  criterios_cubiertos: number;
  criterios_sin_cubrir: string[];
  completo: boolean;
  juicio_sugerido: 'competente' | 'aun_no_competente' | null;
  areas_oportunidad: { codigo: string; criterio: string; descripcion: string; retroalimentacion: string }[];
  reactivos: CedulaReactivo[];
  mejores_practicas?: string | null;
  recomendaciones?: string | null;
  incidencias?: string | null;
}

/** GET certification-process/:id/grupo */
export interface ResumenGrupo {
  id: string; nombre: string; integrantes: number; etapas_visibles: string[];
  diagnostico_modalidad: 'presencial' | 'en_linea' | null; plan_enviado: boolean;
}

/** Lo que regresan plan y diagnóstico en modo grupo. */
export interface ResultadoGrupo { nombre: string; aplicados: number; pendientes: { nombre: string; motivo: string }[] }

/** Documentos que el candidato firma uno por uno, con su propio trazo. */
export type DocumentoFirmaPropia = 'carta_diagnostico' | 'plan' | 'instrumento' | 'cedula';

@Injectable({ providedIn: 'root' })
export class StagesService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly intentos = inject(IntentosService);
  private token() { return this.auth.getToken() ?? ''; }
  private base(id: string) { return `/certification-process/${id}`; }

  private async post<T>(path: string, body: unknown, context?: HttpContext): Promise<{ ok: boolean; data: T | null; error?: string }> {
    try { return { ok: true, data: await firstValueFrom(this.api.post<T>(path, body, this.token(), context)) }; }
    catch (err: unknown) { return { ok: false, data: null, error: this.extractError(err) }; }
  }
  private async get<T>(path: string, fallback: T): Promise<T> {
    try { return await firstValueFrom(this.api.get<T>(path, this.token())); }
    catch { return fallback; }
  }

  /** El formato se firmó en papel: el evaluador registra el escaneo ya subido. */
  registerPaperSignature(id: string, documento: DocumentoFirmado, evidence_id: string) {
    return this.post(`${this.base(id)}/paper-signature`, { documento, evidence_id });
  }

  /** Modo grupo: usa el plan de `id` para otros expedientes del mismo estándar. */
  copiarPlan(id: string, destinos: string[], submit: boolean) {
    return this.post<{ copiados: number; fallidos: number; resultados: { process_id: string; ok: boolean; error?: string }[] }>(
      `${this.base(id)}/plan/copiar`, { destinos, submit });
  }

  /** El evaluador/admin decide si el candidato puede ver esta etapa — reemplaza el badge de estado en su vista. */
  /** Con grupo se aplica a todo el grupo del expediente (modo grupo); sin grupo, a este expediente. */
  setStageCandidateAccess(id: string, stageCode: string, enabled: boolean) {
    return this.post(`${this.base(id)}/stages/${stageCode}/candidate-access`, { enabled });
  }

  /** Modo grupo: integrantes y lo configurado para todo el grupo (null si el expediente no tiene grupo). */
  resumenGrupo(id: string) {
    return this.get<ResumenGrupo | null>(`${this.base(id)}/grupo`, null);
  }

  /** Modo grupo: aviso del evaluador a todos los candidatos del grupo. */
  avisoGrupo(id: string, mensaje: string) {
    return this.post<{ enviados: number; grupo: string }>(`${this.base(id)}/grupo/aviso`, { mensaje }, this.intentos.contexto(`aviso:${id}`));
  }

  // 1) Derechos y obligaciones
  getRights(id: string) { return this.get<DerechosEstado | null>(`${this.base(id)}/rights`, null); }
  acceptRights(id: string, accepted: boolean) { return this.post(`${this.base(id)}/rights`, { accepted }); }

  // 2) Diagnóstico
  getDiagnostic(id: string) { return this.get<Record<string, unknown> | null>(`${this.base(id)}/diagnostic`, null); }

  /** El evaluador elige la modalidad (presencial / en_linea) — arranca la etapa. */
  startDiagnostic(id: string, modality: 'presencial' | 'en_linea') {
    return this.post(`${this.base(id)}/diagnostic/start`, { modality });
  }

  /** Banco de preguntas del estándar de este proceso (para renderizar el examen o repasarlo). */
  getDiagnosticQuestions(id: string) {
    return this.get<DiagnosticQuestion[]>(`${this.base(id)}/diagnostic/questions`, []);
  }

  /** El candidato envía sus respuestas (modalidad en línea) — se autocalifica lo objetivo. */
  submitDiagnosticAnswers(id: string, answers: DiagnosticAnswer[], candidate_signature?: string) {
    return this.post(`${this.base(id)}/diagnostic/answers`, { answers, candidate_signature });
  }

  /** Modalidad presencial: el candidato firma en la app su examen en papel. */
  signPresencialDiagnostic(id: string, signature: string) {
    return this.post(`${this.base(id)}/diagnostic/candidate-signature`, { signature });
  }

  /** El evaluador revisa y cierra la etapa (resultado, observaciones, decisión, firma). */
  saveDiagnostic(id: string, result: string, observations?: string, data?: Record<string, unknown>) {
    return this.post(`${this.base(id)}/diagnostic`, { result, observations, data });
  }

  // 3) Carta compromiso
  getCommitment(id: string) { return this.get<Record<string, unknown> | null>(`${this.base(id)}/commitment`, null); }
  signCommitment(id: string, signed: boolean, signature_path?: string) { return this.post(`${this.base(id)}/commitment`, { signed, signature_path }); }

  // 4) Plan de evaluación
  getPlan(id: string) { return this.get<Record<string, unknown> | null>(`${this.base(id)}/plan`, null); }
  savePlan(id: string, dto: { planned_start?: string; planned_end?: string; location?: string; modality?: string; observations?: string; criteria?: Record<string, unknown>; submit?: boolean; version?: number }) {
    return this.post(`${this.base(id)}/plan`, dto);
  }
  /** El candidato acepta el plan ("Estoy de acuerdo", firmándolo en ese momento) o pide cambios. */
  respondPlan(id: string, accepted: boolean, comentarios?: string, firma?: string) { return this.post(`${this.base(id)}/plan/respond`, { accepted, comentarios, firma }); }
  /** Documentos acordados que el candidato aún no firma con su propio trazo. */
  firmasPendientes(id: string) { return this.get<DocumentoFirmaPropia[]>(`${this.base(id)}/firmas-pendientes`, []); }
  firmarDocumento(id: string, documento: DocumentoFirmaPropia, firma: string) {
    return this.post<{ ok: boolean; pendientes: DocumentoFirmaPropia[] }>(`${this.base(id)}/firmar-documento`, { documento, firma });
  }
  reviewPlan(id: string, approve: boolean, observations?: string) { return this.post(`${this.base(id)}/plan/review`, { approve, observations }); }

  // 5) Preparación de la evaluación
  completePreparacion(id: string, notes?: string) { return this.post(`${this.base(id)}/preparacion/complete`, { notes }); }

  // 6) Cierre de recopilación de evidencias
  completeEvidenceStage(id: string) { return this.post(`${this.base(id)}/evidence-stage/complete`, {}); }

  // 7) Instrumento de evaluación
  getInstrument(id: string) { return this.get<ReactivoRow[]>(`${this.base(id)}/instrument`, []); }
  initInstrument(id: string) { return this.post<{ created: number }>(`${this.base(id)}/instrument/init`, {}); }
  /** Guarda un reactivo en cuanto se califica. */
  saveReactivo(id: string, record: { reactivo_id: string; respuesta?: boolean | null; observaciones?: string; modalidad?: ReactivoModalidad }) {
    return this.post(`${this.base(id)}/instrument/reactivo`, record);
  }
  getBateria(id: string, reactivoId: string) { return this.get<BateriaAplicada | null>(`${this.base(id)}/instrument/${reactivoId}/bateria`, null); }
  saveBateria(id: string, reactivoId: string, respuestas: Record<string, string>) {
    return this.post<BateriaAplicada>(`${this.base(id)}/instrument/${reactivoId}/bateria`, { respuestas });
  }

  // Pre-calificación
  getPrecalificacion(id: string) { return this.get<Precalificacion | null>(`${this.base(id)}/precalificacion`, null); }
  emitPrecalificacion(id: string) { return this.post<Precalificacion>(`${this.base(id)}/precalificacion`, {}); }
  corregirReactivo(id: string, dto: { reactivo_id: string; respuesta: boolean; observaciones?: string; motivo: string }) {
    return this.post<Precalificacion>(`${this.base(id)}/precalificacion/correccion`, dto);
  }

  /** Documentos y ficha del candidato, para el evaluador del expediente. */
  getCandidateFiles(id: string) { return this.get<ArchivosCandidato | null>(`${this.base(id)}/candidate-files`, null); }

  bulkSaveReactivos(id: string, records: { reactivo_id: string; respuesta: boolean | null; observaciones?: string; modalidad?: ReactivoModalidad }[]) {
    return this.post(`${this.base(id)}/instrument/bulk`, { records });
  }

  /** Productos que pide el EC y su estado de entrega. */
  getRequiredProducts(id: string) { return this.get<RequiredProduct[]>(`${this.base(id)}/products`, []); }

  // 8) Cédula de evaluación
  getCedula(id: string) { return this.get<{ total_score: number; observations: string | null; data: CedulaCalculada } | null>(`${this.base(id)}/cedula`, null); }
  /** Resultado del instrumento calculado en vivo (sin guardar). */
  previewCedula(id: string) { return this.get<CedulaCalculada | null>(`${this.base(id)}/cedula/preview`, null); }
  closeCedula(id: string, observations?: string) { return this.post(`${this.base(id)}/cedula/close`, { observations }); }
  checkReadiness(id: string) { return this.get<Readiness>(`${this.base(id)}/readiness`, { ready: false, missing: [] }); }

  // 9) Emisión de juicio
  getJudgment(id: string) { return this.get<Record<string, unknown> | null>(`${this.base(id)}/judgment`, null); }
  emitJudgment(id: string, dto: {
    result: 'competente' | 'aun_no_competente'; observations?: string;
    mejores_practicas?: string; recomendaciones?: string; incidencias?: string; evaluator_signature?: string;
  }) {
    return this.post(`${this.base(id)}/judgment`, dto);
  }

  // 10) Presentación de resultados
  getResultsPresentation(id: string) { return this.get<Record<string, unknown> | null>(`${this.base(id)}/results-presentation`, null); }
  /** El evaluador presenta los resultados (si el candidato ya respondió en persona, se registra aquí). */
  presentResults(id: string, observations?: string, participant_accepted?: boolean) {
    return this.post(`${this.base(id)}/results-presentation`, { participant_accepted, observations });
  }
  /** El candidato manifiesta su conformidad con la cédula y responde la encuesta. */
  respondResults(id: string, accepted: boolean, comments: string | undefined, survey: Record<string, unknown>, survey_fecha: string, survey_firma: string,
    firma_instrumento: string, firma_cedula: string) {
    return this.post(`${this.base(id)}/results-presentation/respond`, { accepted, comments, survey, survey_fecha, survey_firma, firma_instrumento, firma_cedula });
  }

  // 12/13) Encuestas
  getSurveyResponses(id: string) { return this.get<SurveyResponse[]>(`${this.base(id)}/surveys`, []); }
  submitSurvey(id: string, survey_code: 'ENCUESTA_SATISFACCION' | 'ENCUESTA_PROCESO_CERTIFICACION', responses: Record<string, unknown>, fecha_respuesta: string, firma: string) {
    return this.post(`${this.base(id)}/surveys`, { survey_code, responses, fecha_respuesta, firma });
  }
  /** Encuesta 2: el administrador autoriza la corrección y el candidato la hace. */
  allowSurveyCorrection(id: string) { return this.post(`${this.base(id)}/surveys/correction/allow`, {}); }
  correctSurvey(id: string, responses: Record<string, unknown>, fecha_respuesta: string, firma: string) {
    return this.post(`${this.base(id)}/surveys/correction`, { responses, fecha_respuesta, firma });
  }

  getSurveyDefinition(id: string, code: string) { return this.get<SurveyDefinition | null>(`${this.base(id)}/surveys/definition/${code}`, null); }
  /** Cierra el expediente cuando el candidato ya no responde la encuesta del proceso. */
  closeProcess(id: string) { return this.post(`${this.base(id)}/close`, {}); }

  // Ratificación del juicio
  /** @throws Error con el mensaje del backend: un fallo no debe verse como "no hay expedientes". */
  async listDictamenPendientes(): Promise<DictamenPendiente[]> {
    try { return await firstValueFrom(this.api.get<DictamenPendiente[]>('/dictamen/pendientes', this.token())); }
    catch (err: unknown) { throw new Error(this.extractError(err)); }
  }
  getDictamen(id: string) { return this.get<{ vigente: Dictamen | null; historial: Dictamen[] }>(`${this.base(id)}/dictamen`, { vigente: null, historial: [] }); }
  decideDictamen(id: string, decision: 'ratificado' | 'no_ratificado', notas?: string) { return this.post(`${this.base(id)}/dictamen`, { decision, notas }); }
  reponerProceso(id: string, evaluator_id: string) { return this.post(`${this.base(id)}/dictamen/reposicion`, { evaluator_id }); }

  private extractError(err: unknown): string {
    return apiErrorMessage(err);
  }
}
