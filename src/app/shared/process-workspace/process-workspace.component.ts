import { Component, HostListener, inject, signal, computed, input, output, OnDestroy, OnInit } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { CertificationProcessService, CertificationProcessDetail, ProcessStage } from '../../core/services/certification-process.service';
import {
  StagesService, Readiness, ReactivoRow, DiagnosticQuestion, DiagnosticAnswer,
  RequiredProduct, CedulaCalculada, InstrumentoTipo, PlanActividad, PlanRequerimiento,
  ReactivoModalidad, SurveyDefinition, SurveyResponse, Dictamen, PdfFormato, DocumentoFirmado,
  DerechosEstado, Precalificacion, BateriaAplicada, ArchivosCandidato,
} from '../../core/services/stages.service';
import { EvidencesService, Evidence } from '../../core/services/evidences.service';
import { EstandaresService, GuiaObservacion } from '../../core/services/estandares.service';
import { CertificatesService, CertificateRequest, TramiteEstado } from '../../core/services/certificates.service';
import { QualifiedEvaluator } from '../../core/services/certifications.service';
import { ReportsService } from '../../core/services/reports.service';
import { DocumentsService, DOCUMENT_TYPES } from '../../core/services/documents.service';
import { PdfService } from '../../core/services/pdf.service';
import { PdfPreviewDialogService } from '../pdf-preview-dialog/pdf-preview-dialog.service';
import { SignaturePadComponent } from '../signature-pad/signature-pad.component';
import { ConfirmDialogService } from '../confirm-dialog/confirm-dialog.service';

interface DiagOptionDraft { id: string; text: string; left: string; right: string }
interface DiagAnswerDraft { selected_option_id?: string; text?: string; matchByRight?: Record<string, string> }

/** Quién tiene la acción en cada etapa — se muestra como etiqueta en el stepper. */
type StageActor = 'candidato' | 'evaluador' | 'ambos' | 'admin';

interface StageInfo { label: string; short: string; actor: StageActor; description: string }

/** Etapas del Proceso General de certificación (alineación CONOCER). */
const STAGE_INFO: Record<string, StageInfo> = {
  DERECHOS_OBLIGACIONES: { label: 'Derechos y obligaciones', short: 'Derechos', actor: 'candidato',
    description: 'Conoce y acepta tus derechos y obligaciones como candidato.' },
  DIAGNOSTICO: { label: 'Diagnóstico', short: 'Diagnóstico', actor: 'ambos',
    description: 'Examen diagnóstico oficial del estándar: identifica qué tan preparado estás.' },
  CARTA_COMPROMISO: { label: 'Carta de solicitud de interés', short: 'Carta', actor: 'candidato',
    description: 'Manifiesta tu interés; tu firma respalda tu plan, instrumento y cédula de evaluación.' },
  PREPARACION_EVALUACION: { label: 'Preparación de la evaluación', short: 'Preparación', actor: 'evaluador',
    description: 'Plan de evaluación: lo que se evaluará, fechas, requerimientos y acuerdos.' },
  RECOPILACION_EVIDENCIAS: { label: 'Recopilación de evidencias', short: 'Evidencias', actor: 'ambos',
    description: 'Entrega tus productos y el evaluador aplica el instrumento de evaluación.' },
  EMISION_JUICIO: { label: 'Emisión de juicio', short: 'Juicio', actor: 'evaluador',
    description: 'Se genera la cédula de evaluación y se emite el juicio de competencia.' },
  PRESENTACION_RESULTADOS: { label: 'Presentación de resultados', short: 'Resultados', actor: 'ambos',
    description: 'Revisa tu cédula, manifiesta tu conformidad y responde la encuesta.' },
  RATIFICACION_DICTAMEN: { label: 'Ratificación del juicio', short: 'Ratificación', actor: 'admin',
    description: 'La administración revisa que la evaluación se apegó a la normatividad.' },
  TRAMITE_CERTIFICADO: { label: 'Trámite de certificado', short: 'Certificado', actor: 'admin',
    description: 'Seguimiento de tu certificado, que emite CONOCER a través de la ECE/OC.' },
  // Etapas fusionadas (solo aparecen si la migración aún no se corre)
  PLAN_EVALUACION: { label: 'Plan de evaluación', short: 'Plan', actor: 'evaluador', description: '' },
  INSTRUMENTO_EVALUACION: { label: 'Instrumento de evaluación', short: 'Instrumento', actor: 'evaluador', description: '' },
  CEDULA_EVALUACION: { label: 'Cédula de evaluación', short: 'Cédula', actor: 'evaluador', description: '' },
  ENCUESTA_SATISFACCION: { label: 'Encuesta de satisfacción', short: 'Encuesta', actor: 'candidato', description: '' },
  ENCUESTA_PROCESO_CERTIFICACION: { label: 'Encuesta del proceso de certificación', short: 'Encuesta', actor: 'candidato',
    description: 'Se responde al recibir tu certificado.' },
};

/** Etapas del flujo anterior que ahora viven dentro de otras (no se muestran). */
const MERGED_STAGES = ['PLAN_EVALUACION', 'INSTRUMENTO_EVALUACION', 'CEDULA_EVALUACION', 'ENCUESTA_SATISFACCION'];

/** Escala de las encuestas de la ECE. */
const SURVEY_SCALE = [
  { value: '1', label: 'Totalmente en desacuerdo' },
  { value: '2', label: 'Parcialmente en desacuerdo' },
  { value: '3', label: 'De acuerdo' },
  { value: '4', label: 'Muy de acuerdo' },
];

/** Los dos nombres de cada nivel del diagnóstico (Evaluación Diagnóstica y Carta de diagnóstico). */
const DIAG_LEVELS = [
  { result: 'Excelente', label: 'Excelente · Favorable (9-10)', sugerencia: 'Se sugiere continuar con el proceso de certificación.', min: 9 },
  { result: 'Se recomienda alineación', label: 'Se recomienda alineación · Suficiente (7-8)', sugerencia: 'Se sugiere alinear algunos conocimientos previos a la certificación.', min: 7 },
  { result: 'Se recomienda capacitación', label: 'Se recomienda capacitación · Bajo (0-6)', sugerencia: 'Se sugiere tomar capacitación previo a la certificación.', min: 0 },
];

/** Pasos del certificado oficial, en orden. No dependen de fechas ni plazos. */
const TRAMITE_PASOS: { estado: TramiteEstado; label: string }[] = [
  { estado: 'pendiente', label: 'Trámite iniciado' },
  { estado: 'enviado_ece', label: 'Enviado a la ECE/OC' },
  { estado: 'solicitado_conocer', label: 'Solicitado a CONOCER' },
  { estado: 'expedido', label: 'Certificado expedido' },
  { estado: 'entregado', label: 'Certificado entregado' },
];

const PDF_TITULOS: Record<PdfFormato, string> = {
  'carta-diagnostico': 'Carta de diagnóstico',
  'carta-interes': 'Carta de Solicitud de Interés',
  plan: 'Plan de Evaluación',
  cedula: 'Cédula de Evaluación',
  instrumento: 'Instrumento de Evaluación',
  'constancia-participacion': 'Constancia de participación',
  'encuesta-evaluacion': 'Encuesta del proceso de evaluación',
  'encuesta-certificacion': 'Encuesta del proceso de certificación',
};

const TIPO_LABEL: Record<InstrumentoTipo, string> = {
  guia_observacion: 'Guía de observación · Desempeño',
  lista_cotejo: 'Lista de cotejo · Producto',
  cuestionario: 'Cuestionario · Conocimientos',
};

/** Grupo del instrumento aplicado: un instrumento (guía/lista/cuestionario) con sus reactivos. */
interface InstrumentGroup {
  key: string; titulo: string; tipo: InstrumentoTipo; producto: string | null; instrucciones: string | null; rows: ReactivoRow[];
}

/** Fecha de hoy (YYYY-MM-DD) en la hora del navegador. */
function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

@Component({
  selector: 'app-process-workspace',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, SignaturePadComponent],
  templateUrl: './process-workspace.component.html',
  styleUrl: './process-workspace.component.css',
})
export class ProcessWorkspaceComponent implements OnInit, OnDestroy {
  processId = input.required<string>();
  closed = output<void>();

  private readonly auth = inject(AuthService);
  private readonly processSvc = inject(CertificationProcessService);
  private readonly stagesSvc = inject(StagesService);
  private readonly evidencesSvc = inject(EvidencesService);
  private readonly estandaresSvc = inject(EstandaresService);
  private readonly certificatesSvc = inject(CertificatesService);
  private readonly pdfSvc = inject(PdfService);
  private readonly pdfPreview = inject(PdfPreviewDialogService);
  private readonly confirmSvc = inject(ConfirmDialogService);
  private readonly reportsSvc = inject(ReportsService);
  private readonly documentsSvc = inject(DocumentsService);

  readonly tipoLabel = TIPO_LABEL;
  readonly surveyScale = SURVEY_SCALE;
  readonly diagLevels = DIAG_LEVELS;
  readonly tramitePasos = TRAMITE_PASOS;

  loading = signal(true);
  process = signal<CertificationProcessDetail | null>(null);
  /** Etapa abierta en el panel (por defecto la etapa actual). */
  selected = signal<string | null>(null);
  busy = signal(false);
  feedback = signal('');

  // 1) Derechos
  rights = signal<DerechosEstado | null>(null);
  rightsChecked = signal(false);

  // 2) Diagnóstico — cierre del evaluador
  diagnostic = signal<Record<string, unknown> | null>(null);
  diagResult = signal('Excelente');
  diagObservations = signal('');
  diagLugar = signal('');
  diagDecision = signal<'participar' | 'curso_taller' | ''>('');
  diagEvaluatorSignature = signal<string | null>(null);

  // 2) Diagnóstico — examen del candidato (modalidad en línea)
  diagQuestions = signal<DiagnosticQuestion[]>([]);
  diagShuffledOptions = signal<Record<string, DiagOptionDraft[]>>({});
  diagAnswerDraft = signal<Record<string, DiagAnswerDraft>>({});
  diagCandidateSignature = signal<string | null>(null);
  diagSubmittingAnswers = signal(false);
  /** Calificación del evaluador para cada pregunta abierta (question_id → correcta sí/no). */
  diagAbiertaGrades = signal<Record<string, boolean>>({});

  // 2) Diagnóstico — foto del examen (modalidad presencial)
  diagPhoto = signal<Evidence | null>(null);
  diagPhotoUrl = signal<string | null>(null);
  diagPhotoFile: File | null = null;
  diagUploadingPhoto = signal(false);
  diagFirmaPresencial = signal<string | null>(null);

  // 3) Carta compromiso
  commitment = signal<Record<string, unknown> | null>(null);
  cartaSignature = signal<string | null>(null);

  // 4) Preparación (plan de evaluación)
  plan = signal<Record<string, unknown> | null>(null);
  planStart = signal(''); planEnd = signal(''); planLocation = signal(''); planModality = signal('Presencial'); planObservations = signal('');
  planActividades = signal<PlanActividad[]>([]);
  planRequerimientos = signal<PlanRequerimiento[]>([]);
  planResponsable = signal('Candidato');
  planHorario = signal('');
  presentLugar = signal(''); presentFecha = signal(''); presentHorario = signal('');
  planEvaluatorSignature = signal<string | null>(null);
  planComentarios = signal('');
  /** Un administrador reabre un plan ya acordado para cambiar sus fechas. */
  planReprogramando = signal(false);
  paperFile: File | null = null;
  readonly actividadSecciones: { tipo: PlanActividad['tipo']; titulo: string }[] = [
    { tipo: 'desempeno', titulo: 'Desempeños' },
    { tipo: 'producto', titulo: 'Productos' },
    { tipo: 'conocimiento', titulo: 'Conocimientos' },
    { tipo: 'ahv', titulo: 'Actitudes, hábitos y valores' },
    { tipo: 'emergente', titulo: 'Situaciones emergentes' },
  ];
  /** Estructura del instrumento del EC (para mostrar "lo que se te va a evaluar"). */
  guias = signal<GuiaObservacion[]>([]);

  // 5) Recopilación de evidencias
  products = signal<RequiredProduct[]>([]);
  evidences = signal<Evidence[]>([]);
  productFiles: Record<string, File | null> = {};
  /** Evidencia sin producto asociado: histórica o foto tomada durante la evaluación. */
  otherEvidenceFile: File | null = null;
  otherEvidenceType = signal<'historica' | 'foto_evaluacion'>('historica');
  otherEvidenceDesc = signal('');
  uploadingProduct = signal<string | null>(null);
  instrument = signal<ReactivoRow[]>([]);
  /** Estado de guardado de cada reactivo (por id de fila); sin entrada = sin cambios. */
  rowSave = signal<Record<string, 'saving' | 'saved' | 'error'>>({});
  private readonly saveQueue = new Map<string, Promise<void>>();
  private readonly obsTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Cambios más nuevos que el último envío, por fila: el estado final lo fija el último envío. */
  private readonly rowVersions = new Map<string, number>();
  unsavedCount = computed(() => Object.values(this.rowSave()).filter(s => s !== 'saved').length);
  saveFailed = computed(() => Object.values(this.rowSave()).filter(s => s === 'error').length);
  /** Baterías abiertas (por id de reactivo). */
  baterias = signal<Record<string, BateriaAplicada>>({});
  /** Sección del instrumento que se está mostrando (una a la vez). */
  activeGroupKey = signal<string | null>(null);
  /** Mostrar todos los reactivos de la sección o solo los que faltan por evaluar. */
  reactivoFilter = signal<'todos' | 'pendientes'>('todos');
  /** Reactivos con el campo de observaciones abierto. */
  obsOpen = signal<Set<string>>(new Set());

  // 6) Emisión de juicio
  cedulaPreview = signal<CedulaCalculada | null>(null);
  readiness = signal<Readiness | null>(null);
  judgment = signal<Record<string, unknown> | null>(null);
  judgmentResult = signal<'competente' | 'aun_no_competente'>('competente');
  judgmentObservations = signal('');
  mejoresPracticas = signal('');
  recomendaciones = signal('');
  incidencias = signal('No se presentó ninguna.');
  judgmentSignature = signal<string | null>(null);
  precal = signal<Precalificacion | null>(null);
  corrOpen = signal(false);
  corrReactivo = signal<string | null>(null);
  corrRespuesta = signal(true);
  corrObservaciones = signal('');
  corrMotivo = signal('');

  // 7) Presentación de resultados
  cedula = signal<{ total_score: number; observations: string | null; data: CedulaCalculada } | null>(null);
  resultsPresentation = signal<Record<string, unknown> | null>(null);
  presentObservations = signal('');
  candidateAgrees = signal<boolean | null>(null);
  candidateComments = signal('');
  surveyAnswers = signal<Record<string, string>>({});
  survey = signal<SurveyDefinition | null>(null);
  surveyFecha = signal('');
  surveyFirma = signal<string | null>(null);
  /** Respuesta guardada de la encuesta 2 (para candidato y administrador). */
  processSurveyResponse = signal<SurveyResponse | null>(null);
  /** La encuesta 1 ya se respondió: habilita su PDF. */
  evaluacionSurveyRespondida = signal(false);

  // 8) Trámite
  certRequests = signal<CertificateRequest[]>([]);
  myCertificate = signal<{ folio: string; status: string } | null>(null);
  dictamen = signal<Dictamen | null>(null);
  // Documentos del candidato (evaluador del expediente)
  candidateFiles = signal<ArchivosCandidato | null>(null);
  filesOpen = signal(false);
  dictamenNotas = signal('');
  reposicionEvaluadores = signal<QualifiedEvaluator[]>([]);
  reposicionEvaluatorId = signal('');
  entregaModalidad = signal(''); entregaConFoto = signal(true);
  tramiteFolio = signal(''); tramiteFecha = signal('');

  role = computed(() => this.auth.userRole());
  isAdmin = computed(() => this.auth.canManageUsers());
  isEvaluador = computed(() => this.role() === 'EVALUADOR');
  isCandidato = computed(() => this.role() === 'CANDIDATO');
  isAssignedEvaluador = computed(() => this.isEvaluador() && this.process()?.evaluator_id === this.auth.currentUser()?.id);
  canActEvaluador = computed(() => this.isAdmin() || this.isAssignedEvaluador());

  stages = computed<ProcessStage[]>(() => this.process()?.stages ?? []);
  completedCount = computed(() => this.stages().filter(s => s.status === 'completed' || s.status === 'skipped').length);
  progressPct = computed(() => this.stages().length ? Math.round((this.completedCount() / this.stages().length) * 100) : 0);
  /**
   * Primera etapa sin completar — "en dónde va" el proceso. Para el
   * candidato, solo cuenta entre las etapas que su evaluador ya le habilitó.
   */
  currentStage = computed<ProcessStage | null>(() =>
    this.stages().find(s => s.status !== 'completed' && s.status !== 'skipped' && (!this.isCandidato() || s.candidate_access)) ?? null);
  /** Siguiente etapa que el evaluador todavía no le habilita al candidato. */
  nextStageToEnable = computed<ProcessStage | null>(() => this.stages().find(s => !s.candidate_access) ?? null);
  visibleCount = computed(() => this.stages().filter(s => s.candidate_access).length);
  selectedStage = computed<ProcessStage | null>(() =>
    this.stages().find(s => s.stage_code === this.selected()) ?? null);

  // ─── Diagnóstico (computados) ─────────────────────────────────────────────
  diagModality = computed<'presencial' | 'en_linea' | null>(() => {
    const data = this.diagnostic()?.['data'] as Record<string, unknown> | undefined;
    return (data?.['modality'] as 'presencial' | 'en_linea' | undefined) ?? null;
  });
  diagIsSubmitted = computed(() => {
    const data = this.diagnostic()?.['data'] as Record<string, unknown> | undefined;
    return !!data?.['submitted_at'];
  });
  diagIsFinalized = computed(() => !!this.diagnostic()?.['result']);
  /** El candidato ya firmó su diagnóstico en la app o en papel. */
  diagFirmado = computed(() => {
    const data = this.diagnostic()?.['data'] as Record<string, unknown> | undefined;
    return !!data?.['candidate_signature'] || !!data?.['firma_papel'];
  });
  diagServerAnswers = computed<DiagnosticAnswer[]>(() => {
    const data = this.diagnostic()?.['data'] as Record<string, unknown> | undefined;
    return (data?.['answers'] as DiagnosticAnswer[] | undefined) ?? [];
  });
  diagAutoScore = computed(() => {
    const data = this.diagnostic()?.['data'] as Record<string, unknown> | undefined;
    return { score: data?.['auto_score'] as number | undefined, max: data?.['max_auto_score'] as number | undefined };
  });
  /** Calificación sobre 10 — suma de todos los puntos (objetivas + abiertas ya calificadas) entre el total posible. */
  diagCalificacion = computed(() => {
    const questions = this.diagQuestions();
    const totalPoints = questions.reduce((sum, q) => sum + Number(q.points), 0);
    const autoEarned = this.diagAutoScore().score ?? 0;
    const grades = this.diagAbiertaGrades();
    const abiertaEarned = questions
      .filter(q => q.type === 'abierta' && grades[q.id])
      .reduce((sum, q) => sum + Number(q.points), 0);
    const totalEarned = autoEarned + abiertaEarned;
    return totalPoints > 0 ? Math.round((totalEarned / totalPoints) * 10 * 100) / 100 : 0;
  });

  // ─── Instrumento (computados) ─────────────────────────────────────────────
  /** Reactivos agrupados por instrumento, en el orden del IEC. */
  instrumentGroups = computed<InstrumentGroup[]>(() => {
    const groups = new Map<string, InstrumentGroup>();
    for (const r of this.instrument()) {
      const g = r.reactivos?.guias_observacion;
      const key = g?.id ?? 'sin-guia';
      if (!groups.has(key)) {
        groups.set(key, {
          key, titulo: g?.titulo ?? 'Instrumento', tipo: (g?.tipo ?? 'guia_observacion') as InstrumentoTipo,
          producto: g?.producto ?? null, instrucciones: g?.instrucciones ?? null, rows: [],
        });
      }
      groups.get(key)!.rows.push(r);
    }
    return [...groups.values()];
  });

  /** Puntaje en vivo con las reglas del IEC (lo mismo que calcula el backend al emitir el juicio). */
  liveScore = computed(() => {
    const rows = this.instrument();
    let max = 0; let obtained = 0; let penalty = 0; let answered = 0;
    const criterios = new Map<string, boolean>();
    for (const r of rows) {
      const peso = Number(r.reactivos?.peso ?? 0);
      const ahv = !!r.reactivos?.es_actitud_valor;
      const codigo = r.reactivos?.codigo_reactivo ?? '';
      const criterio = codigo.includes('-') ? codigo.slice(codigo.lastIndexOf('-') + 1) : codigo;
      if (!criterios.has(criterio)) criterios.set(criterio, false);
      if (r.respuesta === true) criterios.set(criterio, true);
      if (r.respuesta !== null) answered++;
      if (ahv) { if (r.respuesta === false) { obtained -= peso; penalty += peso; } }
      else { max += peso; if (r.respuesta === true) obtained += peso; }
    }
    const round = (n: number) => Math.round(n * 100) / 100;
    const minimo = this.process()?.estandar?.puntaje_minimo ?? null;
    const cubiertos = [...criterios.values()].filter(Boolean).length;
    return {
      max: round(max), obtained: round(obtained), penalty: round(penalty), answered, total: rows.length,
      minimo: minimo != null ? Number(minimo) : null, criterios: criterios.size, cubiertos,
      pct: max > 0 ? Math.max(0, Math.min(100, (obtained / max) * 100)) : 0,
    };
  });

  productsDelivered = computed(() => this.products().filter(p => p.entregado).length);

  /** Nivel que corresponde a la calificación del diagnóstico en línea. */
  diagNivelSugerido = computed(() => DIAG_LEVELS.find(n => this.diagCalificacion() >= n.min) ?? DIAG_LEVELS[2]);
  diagNivelActual = computed(() => DIAG_LEVELS.find(n => n.result === this.diagResult()) ?? null);
  /** La carta lleva la misma fecha que el diagnóstico. */
  diagFecha = computed(() => {
    const d = this.diagnostic();
    const data = d?.['data'] as Record<string, unknown> | undefined;
    return (data?.['submitted_at'] as string | undefined) ?? (d?.['applied_at'] as string | undefined) ?? null;
  });
  planStatus = computed(() => (this.plan()?.['status'] as string | undefined) ?? null);
  surveyComplete = computed(() => {
    const def = this.survey();
    return !!def && def.questions.every(q => !!this.surveyAnswers()[q.key]);
  });
  /** Trámite vigente del expediente (uno rechazado no cuenta). */
  tramite = computed<CertificateRequest | null>(() =>
    this.certRequests().find(r => r.status !== 'rechazada' && r.status !== 'cancelada') ?? null);
  tramitePasoIndex = computed(() => TRAMITE_PASOS.findIndex(p => p.estado === (this.tramite()?.tramite_estado ?? 'pendiente')));
  tramiteSiguiente = computed(() => {
    const t = this.tramite();
    if (t?.status !== 'aprobada') return null;
    return TRAMITE_PASOS[this.tramitePasoIndex() + 1] ?? null;
  });

  async ngOnInit() {
    await this.load();
    const accessible = this.stages().filter(s => !this.isCandidato() || s.candidate_access);
    const current = this.currentStage() ?? accessible[accessible.length - 1] ?? this.stages()[0] ?? null;
    if (current) await this.select(current);
  }

  async load() {
    this.loading.set(true);
    const data = await this.processSvc.getOne(this.processId());
    if (data) {
      // Tolerante a un backend/BD sin migrar: oculta las etapas fusionadas y
      // calcula el permiso del candidato a partir de la metadata de la etapa.
      data.stages = (data.stages ?? [])
        .filter(s => !MERGED_STAGES.includes(s.stage_code))
        .map(s => {
          const access = s.candidate_access
            ?? (s.stage_code === 'DERECHOS_OBLIGACIONES' || s.metadata?.['candidate_enabled'] === true);
          return { ...s, candidate_access: access, locked: !access };
        });
    }
    this.process.set(data);
    this.loading.set(false);

    if (this.isCandidato()) {
      const mine = await this.certificatesSvc.listMine();
      const match = mine.find(c => c.process_id === this.processId());
      this.myCertificate.set(match ? { folio: match.folio, status: match.status } : null);
    }
  }

  info(code: string): StageInfo {
    return STAGE_INFO[code] ?? { label: code, short: code, actor: 'ambos', description: '' };
  }

  actorLabel(actor: StageActor): string {
    if (actor === 'candidato') return this.isCandidato() ? 'Te toca a ti' : 'Candidato';
    if (actor === 'evaluador') return this.isCandidato() ? 'Tu evaluador' : 'Evaluador';
    if (actor === 'admin') return 'Administración';
    return this.isCandidato() ? 'Tú y tu evaluador' : 'Candidato y evaluador';
  }

  stageState(stage: ProcessStage): 'done' | 'current' | 'locked' | 'open' {
    if (stage.status === 'completed' || stage.status === 'skipped') return 'done';
    if (this.isCandidato() && !stage.candidate_access) return 'locked';
    if (this.currentStage()?.id === stage.id) return 'current';
    return 'open';
  }

  isAlwaysVisible(stage: ProcessStage): boolean {
    return stage.stage_code === 'DERECHOS_OBLIGACIONES';
  }

  /** El evaluador (o admin) da o quita permiso al candidato para ver una etapa. */
  async doToggleCandidateAccess(stage: ProcessStage, event?: Event) {
    event?.stopPropagation();
    if (this.isAlwaysVisible(stage)) return;
    const enabled = !stage.candidate_access;
    this.busy.set(true);
    const res = await this.stagesSvc.setStageCandidateAccess(this.processId(), stage.stage_code, enabled);
    this.busy.set(false);
    if (res.ok) {
      this.feedback.set(enabled
        ? `✅ El candidato ya puede ver "${this.info(stage.stage_code).label}".`
        : `"${this.info(stage.stage_code).label}" quedó oculta para el candidato.`);
      await this.load();
    } else {
      this.feedback.set(res.error ?? 'No se pudo cambiar el permiso de la etapa.');
    }
  }

  statusLabel(status: string): string {
    const map: Record<string, string> = {
      PREPARACION: 'Preparación', DIAGNOSTICO: 'Diagnóstico', EVALUACION: 'Evaluación',
      DICTAMEN: 'Juicio emitido', RESULTADOS: 'Resultados presentados', TRAMITE: 'Trámite de certificado',
      EMISION: 'Certificado entregado', CIERRE: 'Cerrado', AUN_NO_COMPETENTE: 'Aún no competente', CANCELADO: 'Cancelado',
    };
    return map[status] ?? status;
  }

  /** Mensaje "¿qué sigue?" para el candidato, según la etapa actual. */
  candidateNextStep = computed<string>(() => {
    const cur = this.currentStage();
    if (!cur) {
      if (this.myCertificate()) return '¡Felicidades! Tu certificado ya fue entregado.';
      if (this.stages().some(s => !s.candidate_access)) return 'Tu evaluador te habilitará la siguiente etapa cuando corresponda.';
      return 'Tu proceso está completo.';
    }
    switch (cur.stage_code) {
      case 'DERECHOS_OBLIGACIONES': return 'Lee y acepta tus derechos y obligaciones para comenzar.';
      case 'DIAGNOSTICO':
        if (!this.diagModality()) return 'Tu evaluador está preparando tu examen diagnóstico.';
        if (this.diagModality() === 'en_linea' && !this.diagIsSubmitted()) return 'Contesta tu examen diagnóstico en línea.';
        if (this.diagModality() === 'presencial' && !this.diagPhotoUrl()) return 'Sube la foto de tu examen diagnóstico contestado.';
        if (this.diagModality() === 'presencial' && !this.diagFirmado()) return 'Firma tu examen diagnóstico.';
        return 'Tu evaluador está revisando tu diagnóstico.';
      case 'CARTA_COMPROMISO': return 'Lee y firma tu carta de solicitud de interés.';
      case 'PREPARACION_EVALUACION':
        return this.planStatus() === 'propuesto'
          ? 'Revisa tu plan de evaluación y confirma si estás de acuerdo.'
          : 'Tu evaluador está preparando tu plan de evaluación.';
      case 'RECOPILACION_EVIDENCIAS': {
        const total = this.products().length;
        if (total && this.productsDelivered() < total) return `Sube tus productos: llevas ${this.productsDelivered()} de ${total}.`;
        return 'Tu evaluador está aplicando el instrumento de evaluación.';
      }
      case 'EMISION_JUICIO': return 'Tu evaluador está emitiendo tu juicio de competencia.';
      case 'PRESENTACION_RESULTADOS':
        return this.resultsPresentation()?.['presented_at']
          ? 'Revisa tu cédula de evaluación y confirma si estás de acuerdo.'
          : 'Pronto tu evaluador te presentará tus resultados.';
      case 'RATIFICACION_DICTAMEN': return 'La administración está revisando tu expediente.';
      case 'TRAMITE_CERTIFICADO': return 'Tu certificado está en trámite. Indica cómo quieres recibirlo.';
      case 'ENCUESTA_PROCESO_CERTIFICACION': return 'Responde la encuesta del proceso de certificación.';
      default: return this.info(cur.stage_code).description;
    }
  });

  async select(stage: ProcessStage) {
    if (!(await this.confirmarSalida())) return;
    this.selected.set(stage.stage_code);
    this.feedback.set('');
    await this.loadPanel(stage.stage_code);
  }

  private async loadPanel(stageCode: string) {
    const id = this.processId();
    switch (stageCode) {
      case 'DERECHOS_OBLIGACIONES':
        this.rights.set(await this.stagesSvc.getRights(id));
        this.rightsChecked.set(false);
        break;
      case 'DIAGNOSTICO': {
        const d = await this.stagesSvc.getDiagnostic(id);
        this.diagnostic.set(d);
        if (d) {
          if (d['result']) this.diagResult.set(String(d['result']));
          this.diagObservations.set(String(d['observations'] ?? ''));
          const data = (d['data'] as Record<string, unknown>) ?? {};
          this.diagDecision.set((data['decision'] as any) ?? '');
          this.diagEvaluatorSignature.set((data['evaluator_signature'] as string) ?? null);
          this.diagLugar.set((data['lugar'] as string) ?? '');
          const grades = (data['abierta_grades'] as { question_id: string; correct: boolean }[] | undefined) ?? [];
          this.diagAbiertaGrades.set(Object.fromEntries(grades.map(g => [g.question_id, g.correct])));
        }
        await this.loadDiagnosticSubpanel();
        break;
      }
      case 'CARTA_COMPROMISO': {
        const [c, d] = await Promise.all([this.stagesSvc.getCommitment(id), this.stagesSvc.getDiagnostic(id)]);
        this.commitment.set(c);
        this.diagnostic.set(d);
        break;
      }
      case 'PREPARACION_EVALUACION':
      case 'PLAN_EVALUACION': {
        const [p, products] = await Promise.all([this.stagesSvc.getPlan(id), this.stagesSvc.getRequiredProducts(id), this.loadGuias()]);
        this.plan.set(p);
        this.products.set(products);
        if (p) {
          this.planStart.set(String(p['planned_start'] ?? '').slice(0, 10));
          this.planEnd.set(String(p['planned_end'] ?? '').slice(0, 10));
          this.planLocation.set(String(p['location'] ?? ''));
          this.planModality.set(String(p['modality'] ?? 'Presencial'));
          this.planObservations.set(String(p['observations'] ?? ''));
        }
        this.loadPlanCriteria(p);
        break;
      }
      case 'RECOPILACION_EVIDENCIAS':
      case 'INSTRUMENTO_EVALUACION': {
        const [products, evidences, plan] = await Promise.all([this.stagesSvc.getRequiredProducts(id), this.evidencesSvc.list(id), this.stagesSvc.getPlan(id)]);
        this.products.set(products);
        this.evidences.set(evidences);
        this.plan.set(plan);
        if (this.canActEvaluador()) await this.loadInstrument();
        break;
      }
      case 'EMISION_JUICIO':
      case 'CEDULA_EVALUACION': {
        const [judgment, preview, readiness, cedula, precal] = await Promise.all([
          this.stagesSvc.getJudgment(id),
          this.canActEvaluador() ? this.stagesSvc.previewCedula(id) : Promise.resolve(null),
          this.canActEvaluador() ? this.stagesSvc.checkReadiness(id) : Promise.resolve(null),
          this.stagesSvc.getCedula(id),
          this.canActEvaluador() ? this.stagesSvc.getPrecalificacion(id) : Promise.resolve(null),
        ]);
        this.precal.set(precal);
        this.corrReactivo.set(null);
        this.judgment.set(judgment);
        this.cedulaPreview.set(preview);
        this.readiness.set(readiness);
        this.cedula.set(cedula);
        if (preview?.juicio_sugerido) this.judgmentResult.set(preview.juicio_sugerido);
        break;
      }
      case 'PRESENTACION_RESULTADOS':
      case 'ENCUESTA_SATISFACCION':
      case 'ENCUESTA_PROCESO_CERTIFICACION': {
        const [rp, cedula, survey] = await Promise.all([
          this.stagesSvc.getResultsPresentation(id), this.stagesSvc.getCedula(id),
          this.isCandidato() ? this.stagesSvc.getSurveyDefinition(id, stageCode === 'ENCUESTA_PROCESO_CERTIFICACION' ? stageCode : 'ENCUESTA_SATISFACCION') : Promise.resolve(null),
        ]);
        this.resultsPresentation.set(rp);
        this.cedula.set(cedula);
        this.survey.set(survey);
        this.surveyAnswers.set({});
        this.surveyFecha.set(hoyLocal());
        this.surveyFirma.set(null);
        if (stageCode !== 'ENCUESTA_PROCESO_CERTIFICACION' && (this.isCandidato() || this.isAdmin())) {
          const responses = await this.stagesSvc.getSurveyResponses(id);
          this.evaluacionSurveyRespondida.set(responses.some(r => r.survey_definitions?.code === 'ENCUESTA_SATISFACCION'));
        }
        if (stageCode === 'ENCUESTA_PROCESO_CERTIFICACION') {
          this.certRequests.set(await this.certificatesSvc.listRequests(id));
          const responses = this.isCandidato() || this.isAdmin() ? await this.stagesSvc.getSurveyResponses(id) : [];
          const own = responses.find(r => r.survey_definitions?.code === stageCode) ?? null;
          this.processSurveyResponse.set(own);
          if (own?.edit_enabled && this.isCandidato()) {
            this.surveyAnswers.set({ ...own.responses });
            this.surveyFecha.set(own.fecha_respuesta ?? hoyLocal());
          }
        }
        break;
      }
      case 'RATIFICACION_DICTAMEN': {
        const [{ vigente }, rp] = await Promise.all([this.stagesSvc.getDictamen(id), this.stagesSvc.getResultsPresentation(id)]);
        this.dictamen.set(vigente);
        this.resultsPresentation.set(rp);
        const estandarId = this.process()?.estandar_id;
        if (this.isAdmin() && vigente?.decision === 'no_ratificado' && estandarId) {
          const evaluadores = await this.processSvc.getQualifiedEvaluators(estandarId);
          this.reposicionEvaluadores.set(evaluadores.filter(e => e.evaluator_id !== this.process()?.evaluator_id));
        }
        break;
      }
      case 'TRAMITE_CERTIFICADO': {
        const [requests, dictamen] = await Promise.all([this.certificatesSvc.listRequests(id), this.stagesSvc.getDictamen(id)]);
        this.certRequests.set(requests);
        this.dictamen.set(dictamen.vigente);
        const t = this.tramite();
        this.entregaModalidad.set(t?.modalidad_entrega ?? '');
        this.entregaConFoto.set(t?.con_foto ?? true);
        this.tramiteFolio.set(t?.folio_oficial ?? '');
        break;
      }
    }
  }

  private async loadGuias() {
    const estandarId = this.process()?.estandar_id;
    if (!estandarId) return;
    const full = await this.estandaresSvc.getOne(estandarId);
    this.guias.set(full?.guias ?? []);
  }

  guiasDeTipo(tipo: InstrumentoTipo): GuiaObservacion[] {
    return this.guias().filter(g => (g.tipo ?? 'guia_observacion') === tipo);
  }

  private async run(action: () => Promise<{ ok: boolean; error?: string }>, successMsg: string) {
    this.busy.set(true);
    this.feedback.set('');
    const res = await action();
    this.busy.set(false);
    if (res.ok) {
      this.feedback.set(successMsg);
      await this.load();
      const code = this.selected();
      if (code) await this.loadPanel(code);
    } else {
      this.feedback.set(res.error ?? 'Ocurrió un error.');
    }
  }

  async doAcceptRights() {
    if (!this.rightsChecked()) { this.feedback.set('Marca la casilla para manifestar tu aceptación.'); return; }
    await this.run(() => this.stagesSvc.acceptRights(this.processId(), true), '✅ Derechos y obligaciones aceptados.');
  }

  // ─── Diagnóstico ─────────────────────────────────────────────────────────

  private async loadDiagnosticSubpanel() {
    const modality = this.diagModality();
    if (modality === 'en_linea') {
      const questions = await this.stagesSvc.getDiagnosticQuestions(this.processId());
      this.diagQuestions.set(questions);

      const shuffled: Record<string, DiagOptionDraft[]> = {};
      for (const q of questions) {
        if (q.type !== 'unir_reactivos') continue;
        const opts = (q.options as DiagOptionDraft[]).map(o => ({ id: o.id, text: o.text ?? '', left: o.left ?? '', right: o.right ?? '' }));
        for (let i = opts.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [opts[i], opts[j]] = [opts[j], opts[i]];
        }
        shuffled[q.id] = opts;
      }
      this.diagShuffledOptions.set(shuffled);

      // Si ya hay respuestas guardadas (reintento tras revisión), precargar el borrador.
      const draft: Record<string, DiagAnswerDraft> = {};
      for (const a of this.diagServerAnswers()) {
        if (a.selected_option_id) draft[a.question_id] = { selected_option_id: a.selected_option_id };
        else if (a.text) draft[a.question_id] = { text: a.text };
        else if (a.matches?.length) {
          const matchByRight: Record<string, string> = {};
          for (const m of a.matches) matchByRight[m.right_id] = m.selected_left_id;
          draft[a.question_id] = { matchByRight };
        }
      }
      this.diagAnswerDraft.set(draft);
      if (!this.diagIsFinalized()) this.diagResult.set(this.diagNivelSugerido().result);
    } else if (modality === 'presencial') {
      const evs = await this.evidencesSvc.list(this.processId());
      const photo = evs.filter(e => e.evidence_type === 'diagnostico').sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
      this.diagPhoto.set(photo);
      this.diagPhotoUrl.set(photo ? await this.evidencesSvc.getUrl(this.processId(), photo.id) : null);
    }
  }

  async doStartDiagnostic(modality: 'presencial' | 'en_linea') {
    await this.run(() => this.stagesSvc.startDiagnostic(this.processId(), modality), modality === 'presencial' ? '✅ Modalidad: presencial.' : '✅ Modalidad: en línea.');
  }

  getServerAnswer(questionId: string): DiagnosticAnswer | undefined {
    return this.diagServerAnswers().find(a => a.question_id === questionId);
  }

  setAbiertaGrade(questionId: string, correct: boolean) {
    this.diagAbiertaGrades.update(g => ({ ...g, [questionId]: correct }));
    this.diagResult.set(this.diagNivelSugerido().result);
  }

  optionsFor(q: DiagnosticQuestion): DiagOptionDraft[] {
    return q.type === 'unir_reactivos' ? (this.diagShuffledOptions()[q.id] ?? []) : (q.options as DiagOptionDraft[]);
  }

  setOpcionMultiple(q: DiagnosticQuestion, optionId: string) {
    this.diagAnswerDraft.update(d => ({ ...d, [q.id]: { selected_option_id: optionId } }));
  }

  setAbierta(q: DiagnosticQuestion, text: string) {
    this.diagAnswerDraft.update(d => ({ ...d, [q.id]: { text } }));
  }

  setMatch(q: DiagnosticQuestion, rightId: string, leftId: string) {
    this.diagAnswerDraft.update(d => {
      const cur = d[q.id] ?? {};
      return { ...d, [q.id]: { matchByRight: { ...(cur.matchByRight ?? {}), [rightId]: leftId } } };
    });
  }

  async doSubmitDiagnosticAnswers() {
    const draft = this.diagAnswerDraft();
    if (!this.diagCandidateSignature()) { this.feedback.set('Dibuja tu firma antes de enviar.'); return; }

    const answers: DiagnosticAnswer[] = this.diagQuestions().map(q => {
      const a = draft[q.id] ?? {};
      if (q.type === 'unir_reactivos') {
        const matches = Object.entries(a.matchByRight ?? {}).map(([right_id, selected_left_id]) => ({ right_id, selected_left_id }));
        return { question_id: q.id, matches };
      }
      if (q.type === 'opcion_multiple') return { question_id: q.id, selected_option_id: a.selected_option_id };
      return { question_id: q.id, text: a.text };
    });

    this.diagSubmittingAnswers.set(true);
    const res = await this.stagesSvc.submitDiagnosticAnswers(this.processId(), answers, this.diagCandidateSignature() ?? undefined);
    this.diagSubmittingAnswers.set(false);
    if (res.ok) {
      this.feedback.set('✅ Respuestas enviadas. En espera de revisión del evaluador.');
      await this.load();
      await this.loadPanel('DIAGNOSTICO');
    } else {
      this.feedback.set(res.error ?? 'No se pudieron enviar las respuestas.');
    }
  }

  onDiagPhotoSelected(e: Event) {
    const input = e.target as HTMLInputElement;
    this.diagPhotoFile = input.files?.[0] ?? null;
  }

  async doUploadDiagnosticPhoto() {
    if (!this.diagPhotoFile) { this.feedback.set('Selecciona la foto del examen.'); return; }
    this.diagUploadingPhoto.set(true);
    const res = await this.evidencesSvc.upload(this.processId(), this.diagPhotoFile, 'diagnostico');
    this.diagUploadingPhoto.set(false);
    if (res.ok) {
      this.diagPhotoFile = null;
      this.feedback.set('✅ Foto del examen subida.');
      await this.loadPanel('DIAGNOSTICO');
    } else {
      this.feedback.set(res.error ?? 'No se pudo subir la foto.');
    }
  }

  async doSignDiagnosticPresencial() {
    const firma = this.diagFirmaPresencial();
    if (!firma) { this.feedback.set('Dibuja tu firma.'); return; }
    await this.run(() => this.stagesSvc.signPresencialDiagnostic(this.processId(), firma), '✅ Examen firmado.');
  }

  async doSaveDiagnostic() {
    if (!this.diagDecision()) { this.feedback.set('Registra la decisión del candidato.'); return; }
    if (!this.diagIsFinalized() && !this.diagEvaluatorSignature()) { this.feedback.set('Firma el diagnóstico antes de concluirlo.'); return; }
    const abiertaGrades = this.diagQuestions()
      .filter(q => q.type === 'abierta')
      .map(q => ({ question_id: q.id, correct: this.diagAbiertaGrades()[q.id] === true }));

    await this.run(() => this.stagesSvc.saveDiagnostic(this.processId(), this.diagResult(), this.diagObservations(), {
      decision: this.diagDecision() || undefined,
      evaluator_signature: this.diagEvaluatorSignature() ?? undefined,
      lugar: this.diagLugar() || undefined,
      abierta_grades: this.diagModality() === 'en_linea' ? abiertaGrades : undefined,
      calificacion: this.diagModality() === 'en_linea' ? this.diagCalificacion() : undefined,
    }), '✅ Diagnóstico guardado.');
  }


  async doViewDiagnosticoPdf() {
    const token = this.auth.getToken();
    if (!token) return;
    try {
      const url = await this.pdfSvc.getDiagnosticoBlobUrl(this.processId(), token);
      const name = this.process()?.participant?.full_name ?? this.processId();
      this.pdfPreview.open({
        title: 'Evaluación Diagnóstica',
        blobUrl: url,
        fileName: `diagnostico_${name.replace(/\s+/g, '-').toLowerCase()}`,
      });
    } catch {
      this.feedback.set('No se pudo generar el PDF del diagnóstico.');
    }
  }

  /** Abre en vista previa un formato de la ECE generado por el backend. */
  async doViewFormato(formato: PdfFormato) {
    try {
      const url = await this.pdfSvc.getFormatoBlobUrl(formato, this.processId(), this.auth.getToken());
      const name = this.process()?.participant?.full_name ?? this.processId();
      this.pdfPreview.open({
        title: PDF_TITULOS[formato],
        blobUrl: url,
        fileName: `${formato}_${name.replace(/\s+/g, '-').toLowerCase()}`,
      });
    } catch {
      this.feedback.set(`No se pudo generar: ${PDF_TITULOS[formato]}.`);
    }
  }

  // ─── 3) Carta de solicitud de interés ────────────────────────────────────
  async doSignCommitment() {
    if (!this.cartaSignature()) { this.feedback.set('Dibuja tu firma sin salir del recuadro.'); return; }
    await this.run(() => this.stagesSvc.signCommitment(this.processId(), true, this.cartaSignature() ?? undefined), '✅ Carta de solicitud de interés firmada.');
  }

  // ─── 4) Preparación de la evaluación ─────────────────────────────────────
  private loadPlanCriteria(p: Record<string, unknown> | null) {
    const c = (p?.['criteria'] ?? {}) as Record<string, any>;
    this.planActividades.set(c['actividades']?.length ? c['actividades'] : this.actividadesDelInstrumento());
    this.planRequerimientos.set(c['requerimientos'] ?? []);
    this.planResponsable.set(c['responsable_insumos'] ?? 'Candidato');
    this.planHorario.set(c['evaluacion']?.horario ?? '');
    this.presentLugar.set(c['presentacion']?.lugar ?? '');
    this.presentFecha.set(c['presentacion']?.fecha ?? '');
    this.presentHorario.set(c['presentacion']?.horario ?? '');
    this.planEvaluatorSignature.set(c['evaluator_signature'] ?? null);
  }

  /** Lo que se evaluará, tomado del instrumento del estándar. El evaluador pone las fechas. */
  private actividadesDelInstrumento(): PlanActividad[] {
    const fila = (tipo: PlanActividad['tipo'], descripcion: string): PlanActividad => ({ tipo, descripcion, fecha: '' });
    const base: PlanActividad[] = [];
    const ahv: PlanActividad[] = [];
    const emergentes: PlanActividad[] = [];
    for (const g of this.guias()) {
      const propios = (g.reactivos ?? []).filter(r => !r.es_actitud_valor && !this.esEmergente(r));
      if (g.tipo === 'lista_cotejo') base.push(fila('producto', g.producto ?? g.titulo));
      else if (propios.length) base.push(fila(g.tipo === 'cuestionario' ? 'conocimiento' : 'desempeno', g.titulo));
      for (const r of g.reactivos ?? []) {
        if (r.es_actitud_valor) ahv.push(fila('ahv', r.descripcion));
        else if (this.esEmergente(r)) emergentes.push(fila('emergente', r.descripcion));
      }
    }
    return [...base, ...ahv, ...emergentes];
  }

  /** Situación emergente: criterio R… (se deduce del código si el reactivo no trae criterio). */
  esEmergente(r: { criterio?: string | null; codigo_reactivo?: string } | null | undefined): boolean {
    const codigo = r?.codigo_reactivo ?? '';
    const criterio = r?.criterio || (codigo.includes('-') ? codigo.slice(codigo.lastIndexOf('-') + 1) : codigo);
    return /^R\d/i.test(criterio.trim());
  }

  actividadesDe(tipo: PlanActividad['tipo']): PlanActividad[] {
    return this.planActividades().filter(a => a.tipo === tipo);
  }
  setActividadFecha(actividad: PlanActividad, fecha: string) {
    this.planActividades.update(list => list.map(a => a === actividad ? { ...a, fecha } : a));
  }
  /** Atajo: usa la fecha de la evaluación en las actividades que aún no tienen fecha. */
  fillActividadesFecha() {
    const fecha = this.planStart();
    if (!fecha) { this.feedback.set('Indica primero la fecha de evaluación.'); return; }
    this.planActividades.update(list => list.map(a => a.fecha ? a : { ...a, fecha }));
  }
  addRequerimiento() {
    this.planRequerimientos.update(list => [...list, { cantidad: '1', requerimiento: '' }]);
  }
  setRequerimiento(i: number, patch: Partial<PlanRequerimiento>) {
    this.planRequerimientos.update(list => list.map((r, idx) => idx === i ? { ...r, ...patch } : r));
  }
  removeRequerimiento(i: number) {
    this.planRequerimientos.update(list => list.filter((_, idx) => idx !== i));
  }

  async doSavePlan(submit: boolean) {
    if (submit) {
      if (!this.planStart() || !this.planLocation()) { this.feedback.set('Indica la fecha y el lugar de la evaluación.'); return; }
      if (this.planActividades().some(a => !a.fecha)) { this.feedback.set('Establece la fecha de cada actividad del plan.'); return; }
      if (!this.planEvaluatorSignature()) { this.feedback.set('Firma el plan antes de enviarlo al candidato.'); return; }
    }
    await this.run(() => this.stagesSvc.savePlan(this.processId(), {
      planned_start: this.planStart() || undefined, planned_end: this.planEnd() || undefined,
      location: this.planLocation() || undefined, modality: this.planModality() || undefined,
      observations: this.planObservations() || undefined, submit,
      criteria: {
        actividades: this.planActividades(),
        requerimientos: this.planRequerimientos().filter(r => r.requerimiento.trim()),
        responsable_insumos: this.planResponsable(),
        evaluacion: { lugar: this.planLocation(), fecha: this.planStart(), horario: this.planHorario() },
        presentacion: { lugar: this.presentLugar(), fecha: this.presentFecha(), horario: this.presentHorario() },
        evaluator_signature: this.planEvaluatorSignature(),
      },
    }), submit ? '✅ Plan enviado. Queda acordado cuando el candidato lo acepte.' : '✅ Borrador guardado.');
    this.planReprogramando.set(false);
  }

  /** Formato firmado en papel: sube el escaneo y lo registra como firma. */
  onPaperFile(e: Event) {
    this.paperFile = (e.target as HTMLInputElement).files?.[0] ?? null;
  }

  async doPaperSignature(documento: DocumentoFirmado) {
    if (!this.paperFile) { this.feedback.set('Selecciona el escaneo del documento firmado.'); return; }
    const file = this.paperFile;
    await this.run(async () => {
      const subida = await this.evidencesSvc.upload(this.processId(), file, 'documento_firmado', `Firmado en papel: ${documento}`);
      if (!subida.ok || !subida.id) return subida;
      return this.stagesSvc.registerPaperSignature(this.processId(), documento, subida.id);
    }, '✅ Firma en papel registrada.');
    this.paperFile = null;
  }

  async doBackup() {
    const p = this.process();
    if (!p) return;
    this.busy.set(true);
    const ok = await this.reportsSvc.downloadBackup(p.id, p.folio);
    this.busy.set(false);
    this.feedback.set(ok ? '✅ Respaldo descargado. Sus enlaces a archivos duran 30 minutos.' : 'No se pudo generar el respaldo.');
  }

  async doRespondPlan(accepted: boolean) {
    if (!accepted && !this.planComentarios().trim()) { this.feedback.set('Indica qué te gustaría cambiar del plan.'); return; }
    await this.run(() => this.stagesSvc.respondPlan(this.processId(), accepted, this.planComentarios() || undefined),
      accepted ? '✅ Plan de evaluación acordado.' : 'Tu evaluador recibirá tus comentarios.');
  }

  async doEnableForCandidate() {
    await this.run(() => this.processSvc.enableForCandidate(this.processId()), '✅ Acceso del candidato habilitado.');
  }

  // ─── 5) Recopilación de evidencias: productos ────────────────────────────
  onProductFileSelected(guiaId: string, e: Event) {
    const input = e.target as HTMLInputElement;
    this.productFiles[guiaId] = input.files?.[0] ?? null;
  }

  async doUploadProduct(p: RequiredProduct) {
    const file = this.productFiles[p.guia_id];
    if (!file) { this.feedback.set('Selecciona el archivo del producto.'); return; }
    this.uploadingProduct.set(p.guia_id);
    const res = await this.evidencesSvc.upload(this.processId(), file, 'producto', p.producto, p.guia_id);
    this.uploadingProduct.set(null);
    if (res.ok) {
      this.productFiles[p.guia_id] = null;
      this.feedback.set(`✅ Producto "${p.producto}" entregado.`);
      await this.load();
      await this.loadPanel('RECOPILACION_EVIDENCIAS');
    } else {
      this.feedback.set(res.error ?? 'No se pudo subir el producto.');
    }
  }

  async doOpenEvidence(evidenceId: string) {
    const url = await this.evidencesSvc.getUrl(this.processId(), evidenceId);
    if (url) window.open(url, '_blank');
    else this.feedback.set('No se pudo abrir el archivo.');
  }

  async doReviewEvidence(evidenceId: string, status: 'validada' | 'rechazada' | 'requiere_correccion') {
    this.busy.set(true);
    const ok = await this.evidencesSvc.review(this.processId(), evidenceId, status);
    this.busy.set(false);
    if (ok) await this.loadPanel('RECOPILACION_EVIDENCIAS');
    else this.feedback.set('No se pudo actualizar la evidencia.');
  }

  /** El candidato puede borrar lo que subió mientras no esté validado y la recopilación siga abierta; el admin, siempre. */
  canDeleteEvidence(ev: { status: string; uploaded_by?: string | null }): boolean {
    if (this.isAdmin()) return true;
    if (!this.isCandidato() || ev.status === 'validada') return false;
    if (ev.uploaded_by && ev.uploaded_by !== this.auth.currentUser()?.id) return false;
    return this.selectedStage()?.status !== 'completed';
  }

  async doDeleteEvidence(ev: { id: string; file_name: string }) {
    const ok = await this.confirmSvc.ask({
      title: 'Eliminar archivo',
      message: `¿Eliminar "${ev.file_name}"?`,
      detail: 'El archivo se borrará de tu expediente. Después puedes subir el correcto.',
    });
    if (!ok) return;
    this.busy.set(true);
    const res = await this.evidencesSvc.remove(this.processId(), ev.id);
    this.busy.set(false);
    if (res.ok) {
      this.feedback.set(`🗑️ "${ev.file_name}" eliminado.`);
      await this.load();
      await this.loadPanel('RECOPILACION_EVIDENCIAS');
    } else {
      this.feedback.set(res.error ?? 'No se pudo eliminar el archivo.');
    }
  }

  onOtherEvidenceSelected(e: Event) {
    const input = e.target as HTMLInputElement;
    this.otherEvidenceFile = input.files?.[0] ?? null;
  }

  async doUploadOtherEvidence() {
    if (!this.otherEvidenceFile) { this.feedback.set('Selecciona el archivo.'); return; }
    this.busy.set(true);
    const res = await this.evidencesSvc.upload(this.processId(), this.otherEvidenceFile, this.otherEvidenceType(), this.otherEvidenceDesc() || undefined);
    this.busy.set(false);
    if (res.ok) {
      this.otherEvidenceFile = null;
      this.otherEvidenceDesc.set('');
      this.feedback.set('✅ Evidencia agregada al expediente.');
      await this.loadPanel('RECOPILACION_EVIDENCIAS');
    } else {
      this.feedback.set(res.error ?? 'No se pudo subir la evidencia.');
    }
  }

  /** Evidencias sueltas (sin producto asociado): históricas, fotos de la evaluación o del flujo anterior. */
  otherEvidences = computed(() => this.evidences().filter(e => !e.guia_id && e.evidence_type !== 'diagnostico'));

  // ─── 5) Recopilación de evidencias: instrumento ──────────────────────────
  private async loadInstrument() {
    let rows = await this.stagesSvc.getInstrument(this.processId());
    // Se prepara solo la primera vez que el evaluador abre la etapa.
    if (!rows.length && this.planStatus() === 'aprobado') {
      const init = await this.stagesSvc.initInstrument(this.processId());
      if (init.ok) rows = await this.stagesSvc.getInstrument(this.processId());
    }
    this.instrument.set(rows);
    this.rowSave.set({});
    this.baterias.set({});
    const firstPending = this.instrumentGroups().find(g => g.rows.some(r => r.respuesta === null));
    this.activeGroupKey.set((firstPending ?? this.instrumentGroups()[0])?.key ?? null);
  }

  private groupKeyOf(row: ReactivoRow): string {
    return row.reactivos?.guias_observacion?.id ?? 'sin-guia';
  }
  isGroupUnsaved(group: InstrumentGroup): boolean {
    const estados = this.rowSave();
    return group.rows.some(r => estados[r.id] && estados[r.id] !== 'saved');
  }

  private setRowState(ids: string[], state: 'saving' | 'saved' | 'error') {
    this.rowSave.update(s => { const n = { ...s }; for (const id of ids) n[id] = state; return n; });
  }

  /** Los envíos de una misma fila salen en orden, para que el último cambio sea el que quede. */
  private enqueue(key: string, tarea: () => Promise<void>): Promise<void> {
    const siguiente = (this.saveQueue.get(key) ?? Promise.resolve()).then(tarea);
    this.saveQueue.set(key, siguiente);
    void siguiente.finally(() => { if (this.saveQueue.get(key) === siguiente) this.saveQueue.delete(key); });
    return siguiente;
  }

  private touchRow(id: string) {
    this.rowVersions.set(id, (this.rowVersions.get(id) ?? 0) + 1);
    this.setRowState([id], 'saving');
  }

  private persistRow(id: string): Promise<void> {
    const timer = this.obsTimers.get(id);
    if (timer) { clearTimeout(timer); this.obsTimers.delete(id); }
    return this.enqueue(id, async () => {
      const r = this.instrument().find(f => f.id === id);
      if (!r) return;
      const version = this.rowVersions.get(id);
      const res = await this.stagesSvc.saveReactivo(this.processId(), {
        reactivo_id: r.reactivo_id, respuesta: r.respuesta, observaciones: r.observaciones ?? undefined, modalidad: r.modalidad ?? undefined,
      });
      if (!res.ok) {
        this.setRowState([id], 'error');
        this.feedback.set(`No se pudo guardar ${r.reactivos?.codigo_reactivo ?? 'el reactivo'}: ${res.error ?? 'revisa tu conexión'}`);
      } else if (this.rowVersions.get(id) === version) {
        this.setRowState([id], 'saved');
      }
    });
  }

  setReactivoRespuesta(row: ReactivoRow, value: boolean) {
    this.instrument.update(list => list.map(r => r.id === row.id ? { ...r, respuesta: value } : r));
    this.touchRow(row.id);
    void this.persistRow(row.id);
  }
  setReactivoModalidad(row: ReactivoRow, modalidad: ReactivoModalidad) {
    this.instrument.update(list => list.map(r => r.id === row.id ? { ...r, modalidad } : r));
    this.touchRow(row.id);
    void this.persistRow(row.id);
  }
  /** Las observaciones se guardan cuando se deja de escribir. */
  setReactivoObs(row: ReactivoRow, value: string) {
    this.instrument.update(list => list.map(r => r.id === row.id ? { ...r, observaciones: value } : r));
    this.touchRow(row.id);
    const timer = this.obsTimers.get(row.id);
    if (timer) clearTimeout(timer);
    this.obsTimers.set(row.id, setTimeout(() => void this.persistRow(row.id), 800));
  }
  retryRow(row: ReactivoRow) {
    this.touchRow(row.id);
    void this.persistRow(row.id);
  }

  /** Envía lo pendiente y reintenta lo que falló. Devuelve true si ya no queda nada sin guardar. */
  async flushInstrument(): Promise<boolean> {
    const estados = this.rowSave();
    const pendientes = Object.keys(estados).filter(id => estados[id] === 'error' || this.obsTimers.has(id));
    for (const id of pendientes) { this.touchRow(id); void this.persistRow(id); }
    while (this.saveQueue.size) await Promise.all(this.saveQueue.values());
    return this.unsavedCount() === 0;
  }

  /** Antes de salir de la pantalla: guarda lo pendiente y, si no se pudo, pide confirmación. */
  private async confirmarSalida(): Promise<boolean> {
    if (await this.flushInstrument()) return true;
    return this.confirmSvc.ask({
      title: 'Hay reactivos sin guardar',
      message: `${this.unsavedCount()} reactivo(s) no se pudieron guardar. ¿Salir de todos modos?`,
      detail: 'Si sales ahora perderás esas calificaciones. Revisa tu conexión y reinténtalo para conservarlas.',
      confirmText: 'Sí, salir',
    });
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent) {
    if (this.unsavedCount() > 0) event.preventDefault();
  }

  ngOnDestroy() {
    void this.flushInstrument();
  }

  /** Marca «Cumple» a todos los reactivos sin responder de una sección (atajo para el evaluador). */
  markAllYes(group: InstrumentGroup) {
    const ids = new Set(group.rows.filter(r => r.respuesta === null).map(r => r.id));
    if (!ids.size) return;
    this.instrument.update(list => list.map(r => ids.has(r.id) ? { ...r, respuesta: true } : r));
    for (const id of ids) this.touchRow(id);
    for (const id of ids) void this.persistRow(id);
  }

  // ─── Baterías de preguntas ───────────────────────────────────────────────
  /** La batería aplica a cuestionarios y a la situación emergente evaluada por cuestionario. */
  usaBateria(group: InstrumentGroup, r: ReactivoRow): boolean {
    return !!r.bateria_total && (group.tipo === 'cuestionario' || (this.esEmergente(r.reactivos) && r.modalidad === 'cuestionario'));
  }
  async toggleBateria(r: ReactivoRow) {
    const abierta = this.baterias()[r.reactivo_id];
    if (abierta) {
      this.baterias.update(b => { const n = { ...b }; delete n[r.reactivo_id]; return n; });
      return;
    }
    const bateria = await this.stagesSvc.getBateria(this.processId(), r.reactivo_id);
    if (bateria) this.baterias.update(b => ({ ...b, [r.reactivo_id]: bateria }));
    else this.feedback.set('No se pudo abrir la batería.');
  }
  setBateriaRespuesta(r: ReactivoRow, orden: number, opcion: string) {
    const actual = this.baterias()[r.reactivo_id];
    if (!actual) return;
    const respuestas: Record<string, string> = { ...actual.respuestas, [orden]: opcion };
    const aciertos = actual.preguntas.filter(p => respuestas[p.orden] === p.correcta).length;
    this.baterias.update(b => ({ ...b, [r.reactivo_id]: { ...actual, respuestas, aciertos } }));
    void this.enqueue(`bateria:${r.reactivo_id}`, async () => {
      const res = await this.stagesSvc.saveBateria(this.processId(), r.reactivo_id, this.baterias()[r.reactivo_id]?.respuestas ?? respuestas);
      if (!res.ok) this.feedback.set(`No se guardó la respuesta de la batería: ${res.error ?? 'revisa tu conexión'}`);
    });
  }

  activeGroup = computed<InstrumentGroup | null>(() => {
    const groups = this.instrumentGroups();
    return groups.find(g => g.key === this.activeGroupKey()) ?? groups[0] ?? null;
  });
  activeGroupIndex = computed(() => this.instrumentGroups().findIndex(g => g.key === this.activeGroup()?.key));
  visibleRows = computed<ReactivoRow[]>(() => {
    const g = this.activeGroup();
    if (!g) return [];
    return this.reactivoFilter() === 'pendientes' ? g.rows.filter(r => r.respuesta === null) : g.rows;
  });

  selectGroup(group: InstrumentGroup) {
    this.activeGroupKey.set(group.key);
  }
  goToGroup(offset: number) {
    const groups = this.instrumentGroups();
    const next = groups[this.activeGroupIndex() + offset];
    if (next) this.activeGroupKey.set(next.key);
  }
  toggleObs(row: ReactivoRow) {
    this.obsOpen.update(s => { const n = new Set(s); n.has(row.id) ? n.delete(row.id) : n.add(row.id); return n; });
  }
  isObsOpen(row: ReactivoRow): boolean {
    return this.obsOpen().has(row.id) || !!row.observaciones;
  }
  /** Ícono corto del tipo de instrumento para las pestañas. */
  tipoIcon(tipo: InstrumentoTipo): string {
    return tipo === 'lista_cotejo' ? '📄' : tipo === 'cuestionario' ? '🧠' : '🎯';
  }

  /** Puntaje obtenido por un reactivo: cumple = todo su peso, no cumple = 0 (AHV: no cumple resta). */
  reactivoPuntos(r: ReactivoRow): number {
    const peso = Number(r.reactivos?.peso ?? 0);
    if (r.respuesta === null) return 0;
    if (r.reactivos?.es_actitud_valor) return r.respuesta ? 0 : -peso;
    return r.respuesta ? peso : 0;
  }

  /** Avance de una sección del instrumento. */
  groupStats(group: InstrumentGroup) {
    let max = 0; let obtenido = 0; let contestados = 0;
    for (const r of group.rows) {
      if (!r.reactivos?.es_actitud_valor) max += Number(r.reactivos?.peso ?? 0);
      obtenido += this.reactivoPuntos(r);
      if (r.respuesta !== null) contestados++;
    }
    const round = (n: number) => Math.round(n * 100) / 100;
    return { max: round(max), obtenido: round(obtenido), contestados, total: group.rows.length };
  }

  async doCompleteEvidenceStage() {
    if (!(await this.flushInstrument())) {
      this.feedback.set(`Quedan ${this.unsavedCount()} reactivo(s) sin guardar. Revisa tu conexión y reintenta antes de cerrar.`);
      return;
    }
    await this.run(() => this.stagesSvc.completeEvidenceStage(this.processId()), '✅ Recopilación de evidencias cerrada. Ya puedes emitir el juicio.');
  }

  // ─── 6) Pre-calificación ─────────────────────────────────────────────────
  async doEmitPrecalificacion() {
    await this.run(() => this.stagesSvc.emitPrecalificacion(this.processId()), '✅ Pre-calificación emitida. El candidato no la ve.');
  }
  startCorreccion(r: { reactivo_id: string; respuesta: boolean | null; observaciones: string | null }) {
    this.corrReactivo.set(r.reactivo_id);
    this.corrRespuesta.set(!r.respuesta);
    this.corrObservaciones.set(r.observaciones ?? '');
    this.corrMotivo.set('');
  }
  async doCorregirReactivo() {
    const reactivo_id = this.corrReactivo();
    if (!reactivo_id) return;
    if (this.corrMotivo().trim().length < 5) { this.feedback.set('Indica el motivo de la corrección.'); return; }
    await this.run(() => this.stagesSvc.corregirReactivo(this.processId(), {
      reactivo_id, respuesta: this.corrRespuesta(), observaciones: this.corrObservaciones(), motivo: this.corrMotivo().trim(),
    }), '✅ Corrección registrada.');
  }

  // ─── Documentos del candidato ────────────────────────────────────────────
  async toggleCandidateFiles() {
    this.filesOpen.update(v => !v);
    if (this.filesOpen()) {
      const archivos = await this.stagesSvc.getCandidateFiles(this.processId());
      this.candidateFiles.set(archivos);
      if (!archivos) this.feedback.set('No se pudieron cargar los documentos del candidato.');
    }
  }
  documentLabel(type: string): string {
    return DOCUMENT_TYPES.find(t => t.value === type)?.label ?? type;
  }
  documentStatusLabel(status: string): string {
    return ({ pending: 'Por validar', validated: 'Validado', rejected: 'Rechazado', enviada: 'Enviada', validada: 'Validada', rechazada: 'Rechazada', borrador: 'Borrador' } as Record<string, string>)[status] ?? status;
  }
  async doOpenCandidateDocument(id: string) {
    const url = await this.documentsSvc.getUrl(id);
    if (url) window.open(url, '_blank');
    else this.feedback.set('No se pudo abrir el documento.');
  }
  async doViewFicha(fichaId: string) {
    try {
      const url = await this.pdfSvc.getFichaRegistroBlobUrlByFichaId(fichaId, this.auth.getToken());
      const name = this.process()?.participant?.full_name ?? this.processId();
      this.pdfPreview.open({ title: 'Ficha de registro', blobUrl: url, fileName: `ficha_${name.replace(/\s+/g, '-').toLowerCase()}` });
    } catch {
      this.feedback.set('No se pudo generar la ficha de registro.');
    }
  }

  // ─── 6) Emisión de juicio ────────────────────────────────────────────────
  async doEmitJudgment() {
    if (!this.judgmentSignature()) { this.feedback.set('Firma la cédula antes de emitir el juicio.'); return; }
    await this.run(
      () => this.stagesSvc.emitJudgment(this.processId(), {
        result: this.judgmentResult(),
        observations: this.judgmentObservations() || undefined,
        mejores_practicas: this.mejoresPracticas() || undefined,
        recomendaciones: this.recomendaciones() || undefined,
        incidencias: this.incidencias() || undefined,
        evaluator_signature: this.judgmentSignature() ?? undefined,
      }),
      '✅ Cédula generada y juicio emitido.',
    );
  }

  // ─── 7) Presentación de resultados ───────────────────────────────────────
  async doPresentResults() {
    await this.run(() => this.stagesSvc.presentResults(this.processId(), this.presentObservations() || undefined),
      '✅ Resultados presentados. El candidato ya puede ver su cédula.');
  }

  setSurveyAnswer(key: string, value: string) {
    this.surveyAnswers.update(a => ({ ...a, [key]: value }));
  }

  async doRespondResults() {
    if (this.candidateAgrees() === null) { this.feedback.set('Indica si estás de acuerdo con el juicio de evaluación.'); return; }
    if (!this.surveyReady()) return;
    await this.run(
      () => this.stagesSvc.respondResults(this.processId(), this.candidateAgrees()!, this.candidateComments() || undefined, this.surveyAnswers(), this.surveyFecha(), this.surveyFirma()!),
      '✅ ¡Gracias! Tu respuesta quedó registrada.',
    );
  }

  // ─── Encuesta del proceso de certificación ───────────────────────────────
  async doSubmitProcessSurvey() {
    if (!this.surveyReady()) return;
    await this.run(() => this.stagesSvc.submitSurvey(this.processId(), 'ENCUESTA_PROCESO_CERTIFICACION', this.surveyAnswers(), this.surveyFecha(), this.surveyFirma()!),
      '✅ ¡Gracias! Tu proceso de certificación quedó concluido.');
  }

  private surveyReady(): boolean {
    if (!this.surveyComplete()) { this.feedback.set('Responde todas las preguntas de la encuesta.'); return false; }
    if (!this.surveyFecha()) { this.feedback.set('Indica la fecha de la encuesta.'); return false; }
    if (!this.surveyFirma()) { this.feedback.set('Firma la encuesta antes de enviarla.'); return false; }
    return true;
  }

  async doAllowSurveyCorrection() {
    const ok = await this.confirmSvc.ask({
      title: 'Permitir corrección',
      message: '¿Permitir que el candidato corrija esta encuesta?',
      detail: 'El candidato podrá cambiar la fecha y sus respuestas una vez, y deberá volver a firmar. La versión anterior queda guardada.',
    });
    if (!ok) return;
    await this.run(() => this.stagesSvc.allowSurveyCorrection(this.processId()), '✅ El candidato ya puede corregir su encuesta.');
  }

  async doCorrectSurvey() {
    if (!this.surveyReady()) return;
    await this.run(() => this.stagesSvc.correctSurvey(this.processId(), this.surveyAnswers(), this.surveyFecha(), this.surveyFirma()!),
      '✅ Tu corrección quedó guardada.');
  }

  async doCloseProcess() {
    const ok = await this.confirmSvc.ask({
      title: 'Cerrar expediente',
      message: '¿Cerrar el expediente sin la encuesta del candidato?',
      detail: 'El candidato ya no podrá responderla.',
    });
    if (!ok) return;
    await this.run(() => this.stagesSvc.closeProcess(this.processId()), '✅ Expediente cerrado.');
  }

  // ─── Ratificación del juicio ───────────────────────────────────────────────────
  async doDecideDictamen(decision: 'ratificado' | 'no_ratificado') {
    if (decision === 'no_ratificado' && !this.dictamenNotas().trim()) {
      this.feedback.set('Indica por qué no se ratifica el juicio.');
      return;
    }
    const ok = await this.confirmSvc.ask({
      title: decision === 'ratificado' ? 'Ratificar juicio' : 'No ratificar juicio',
      message: decision === 'ratificado' ? '¿Ratificar el juicio del evaluador?' : '¿Confirmas que el evaluador no se apegó a la normatividad?',
      detail: decision === 'ratificado'
        ? 'Si el juicio es Competente, podrá iniciarse el trámite del certificado.'
        : 'El proceso se repondrá al candidato, sin costo y con un evaluador distinto.',
    });
    if (!ok) return;
    await this.run(() => this.stagesSvc.decideDictamen(this.processId(), decision, this.dictamenNotas() || undefined), '✅ Dictamen registrado.');
  }

  async doReponerProceso() {
    if (!this.reposicionEvaluatorId()) { this.feedback.set('Elige al nuevo evaluador.'); return; }
    const ok = await this.confirmSvc.ask({
      title: 'Reponer proceso',
      message: '¿Reponer la evaluación con el evaluador elegido?',
      detail: 'Se reinician plan, instrumento, cédula, juicio y resultados. La evaluación anterior queda guardada en el dictamen; el diagnóstico y la carta se conservan.',
    });
    if (!ok) return;
    await this.run(() => this.stagesSvc.reponerProceso(this.processId(), this.reposicionEvaluatorId()), '✅ Proceso repuesto con el nuevo evaluador.');
  }

  // ─── 8) Trámite de certificado ───────────────────────────────────────────
  async doSavePreferencias(req: CertificateRequest) {
    if (!this.entregaModalidad()) { this.feedback.set('Elige la modalidad de entrega.'); return; }
    await this.run(() => this.certificatesSvc.setPreferences(req.id, this.entregaModalidad(), this.entregaConFoto()), '✅ Preferencias de entrega guardadas.');
  }

  async doAdvanceTramite(req: CertificateRequest, estado: TramiteEstado) {
    await this.run(() => this.certificatesSvc.updateTramite(req.id, {
      estado,
      folio_oficial: estado === 'expedido' ? this.tramiteFolio() || undefined : undefined,
      fecha_expedicion: estado === 'expedido' ? this.tramiteFecha() || undefined : undefined,
      fecha_entrega: estado === 'entregado' ? this.tramiteFecha() || undefined : undefined,
    }), '✅ Trámite actualizado.');
    this.tramiteFecha.set('');
  }

  async doCreateCertRequest() {
    this.busy.set(true);
    const res = await this.certificatesSvc.createRequest(this.processId());
    this.busy.set(false);
    if (res.ok) {
      this.feedback.set('✅ Trámite de certificado iniciado.');
      this.certRequests.set(await this.certificatesSvc.listRequests(this.processId()));
      await this.load();
    } else {
      this.feedback.set(res.error ?? 'No se pudo iniciar el trámite.');
    }
  }

  async doReviewCertRequest(req: CertificateRequest, approve: boolean) {
    this.busy.set(true);
    const res = await this.certificatesSvc.reviewRequest(req.id, approve);
    this.busy.set(false);
    if (res.ok) {
      this.feedback.set(approve ? '✅ Trámite enviado a la ECE/OC.' : 'Trámite rechazado.');
      this.certRequests.set(await this.certificatesSvc.listRequests(this.processId()));
      await this.load();
    } else {
      this.feedback.set(res.error ?? 'No se pudo revisar el trámite.');
    }
  }

  async close() {
    if (await this.confirmarSalida()) this.closed.emit();
  }
}
