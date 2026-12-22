import { nombrePdf } from '../../core/utils/nombre-pdf';
import { Component, ElementRef, HostListener, WritableSignal, effect, viewChild, forwardRef, inject, signal, computed, input, output, OnDestroy, OnInit } from '@angular/core';
import { EvidenciaGrupoService } from '../../core/services/evidencia-grupo.service';
import { EvidenciaGrupoComponent } from '../evidencia-grupo/evidencia-grupo.component';
import { CommonModule, DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { AvanceGrupo, AvanceCandidato } from '../../core/services/certification-process.service';
import { CertificationProcessService, CertificationProcessDetail, ProcessStage } from '../../core/services/certification-process.service';
import { StagesService, Readiness, ReactivoRow, DiagnosticQuestion, DiagnosticAnswer, RequiredProduct, CedulaCalculada, InstrumentoTipo, PlanActividad, PlanRequerimiento, ReactivoModalidad, SurveyDefinition, SurveyResponse, Dictamen, PdfFormato, DerechosEstado, Precalificacion, BateriaAplicada, ArchivosCandidato, ResumenGrupo, ResultadoGrupo, DocumentoFirmaPropia } from '../../core/services/stages.service';
import { EvidencesService, Evidence } from '../../core/services/evidences.service';
import { EstandaresService, GuiaObservacion } from '../../core/services/estandares.service';
import { CertificatesService, CertificateRequest } from '../../core/services/certificates.service';
import { QualifiedEvaluator } from '../../core/services/certifications.service';
import { ReportsService } from '../../core/services/reports.service';
import { DocumentsService, DOCUMENT_TYPES } from '../../core/services/documents.service';
import { PdfService } from '../../core/services/pdf.service';
import { PdfPreviewDialogService } from '../pdf-preview-dialog/pdf-preview-dialog.service';
import { SignaturePadComponent } from '../signature-pad/signature-pad.component';
import { AvisoBorradorComponent } from '../aviso-borrador/aviso-borrador.component';
import { borradorDeSenales } from '../../core/services/borradores.service';
import { ConfirmDialogService } from '../confirm-dialog/confirm-dialog.service';
import { criterioDeCodigo } from '../../core/utils/iec-import';
import { WorkspaceContext } from './workspace-context';
import { PanelLayoutService } from '../../core/services/panel-layout.service';
import { estadoProceso } from '../../core/utils/estados-proceso';
import { EtapaRatificacionComponent } from './etapas/etapa-ratificacion.component';
import { EtapaTramiteComponent } from './etapas/etapa-tramite.component';
import { GrupoAvanceTablaComponent } from './grupo-avance-tabla.component';
import { FirmaEvaluadorComponent } from './firma-evaluador.component';
import { FirmaGuardadaService } from '../../core/services/evaluacion-presencial.service';
import { EtapaDerechosComponent } from './etapas/etapa-derechos.component';
import { EtapaCartaComponent } from './etapas/etapa-carta.component';
import { FirmaPapelComponent } from './etapas/firma-papel.component';
import { EtapaResultadosComponent } from './etapas/etapa-resultados.component';
import { EtapaEncuestaComponent } from './etapas/etapa-encuesta.component';
import { EtapaJuicioComponent } from './etapas/etapa-juicio.component';
import { InicioService, EtapaRuta } from '../../core/services/inicio.service';
import { ModoCandidatoService } from '../../core/services/modo-candidato.service';

interface DiagOptionDraft { id: string; text: string; left: string; right: string }
interface DiagAnswerDraft { selected_option_id?: string; text?: string; matchByRight?: Record<string, string> }

/** Quién tiene la acción en cada etapa — se muestra como etiqueta en el stepper. */
export type StageActor = 'candidato' | 'evaluador' | 'ambos' | 'admin';

export interface StageInfo { label: string; short: string; actor: StageActor; description: string }

/** Etapas del Proceso General de certificación (alineación CONOCER). */
export const STAGE_INFO: Record<string, StageInfo> = {
  DERECHOS_OBLIGACIONES: { label: 'Derechos y obligaciones', short: 'Derechos', actor: 'candidato',
    description: 'Conoce y acepta tus derechos y obligaciones como candidato.' },
  DIAGNOSTICO: { label: 'Diagnóstico', short: 'Diagnóstico', actor: 'ambos',
    description: 'Examen diagnóstico oficial del estándar: identifica qué tan preparado estás.' },
  CARTA_COMPROMISO: { label: 'Carta de solicitud de interés', short: 'Carta', actor: 'candidato',
    description: 'Manifiesta tu interés en certificarte y firma tu carta.' },
  PREPARACION_EVALUACION: { label: 'Preparación de la evaluación', short: 'Preparación', actor: 'evaluador',
    description: 'Plan de evaluación: lo que se evaluará, fechas, requerimientos y acuerdos.' },
  RECOPILACION_EVIDENCIAS: { label: 'Examen y evidencias', short: 'Examen', actor: 'ambos',
    description: 'Contesta tu examen en línea y entrega tus productos (evidencias).' },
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
/** Código del paso 0 (firma del evaluador) en la vista del grupo; no es una etapa del proceso. */
const PASO_FIRMA = '__FIRMA__';
/** Vista del grupo: evidencia de la evaluación (fotos, lista de asistencia…). */
const PASO_EVIDENCIA = '__EVIDENCIA__';

const MERGED_STAGES = ['PLAN_EVALUACION', 'INSTRUMENTO_EVALUACION', 'CEDULA_EVALUACION', 'ENCUESTA_SATISFACCION'];

/**
 * Fases del proceso, como los módulos de un curso: agrupan las etapas en la
 * navegación lateral. Incluye los códigos fusionados por si la BD no está migrada.
 */
const FASES: { id: string; titulo: string; codigos: string[] }[] = [
  { id: 'inicio', titulo: 'Inicio del proceso', codigos: ['DERECHOS_OBLIGACIONES', 'DIAGNOSTICO', 'CARTA_COMPROMISO'] },
  { id: 'evaluacion', titulo: 'Evaluación', codigos: ['PREPARACION_EVALUACION', 'PLAN_EVALUACION', 'RECOPILACION_EVIDENCIAS', 'INSTRUMENTO_EVALUACION', 'EMISION_JUICIO', 'CEDULA_EVALUACION'] },
  { id: 'resultados', titulo: 'Resultados y dictamen', codigos: ['PRESENTACION_RESULTADOS', 'ENCUESTA_SATISFACCION', 'RATIFICACION_DICTAMEN'] },
  { id: 'certificacion', titulo: 'Certificación', codigos: ['TRAMITE_CERTIFICADO', 'ENCUESTA_PROCESO_CERTIFICACION'] },
];

/** Para buscar sin importar acentos ni mayúsculas. */
const normalizar = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Escala de las encuestas de la ECE. */
/** Los dos nombres de cada nivel del diagnóstico (Evaluación Diagnóstica y Carta de diagnóstico). */
const DIAG_LEVELS = [
  { result: 'Excelente', label: 'Excelente · Favorable (9-10)', sugerencia: 'Se sugiere continuar con el proceso de certificación.', min: 9 },
  { result: 'Se recomienda alineación', label: 'Se recomienda alineación · Suficiente (7-8)', sugerencia: 'Se sugiere alinear algunos conocimientos previos a la certificación.', min: 7 },
  { result: 'Se recomienda capacitación', label: 'Se recomienda capacitación · Bajo (0-6)', sugerencia: 'Se sugiere tomar capacitación previo a la certificación.', min: 0 },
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

import { acceptDe, ayudaDe, validarArchivo } from '../../core/utils/politica-archivos';
@Component({
  selector: 'app-process-workspace',
  standalone: true,
  imports: [EvidenciaGrupoComponent, CommonModule, FormsModule, DatePipe, SignaturePadComponent, AvisoBorradorComponent, EtapaRatificacionComponent, EtapaTramiteComponent,
    EtapaDerechosComponent, EtapaCartaComponent, FirmaPapelComponent,
    EtapaResultadosComponent, EtapaEncuestaComponent, EtapaJuicioComponent, GrupoAvanceTablaComponent,
    NgTemplateOutlet, FirmaEvaluadorComponent, forwardRef(() => ProcessWorkspaceComponent)],
  // Las etapas de etapas/ leen el expediente a través de este contexto.
  providers: [{ provide: WorkspaceContext, useExisting: forwardRef(() => ProcessWorkspaceComponent) }],
  templateUrl: './process-workspace.component.html',
  styleUrls: ['./pw-comun.css', './process-workspace.component.css', './pw-instrumento.css'],
})
export class ProcessWorkspaceComponent implements OnInit, OnDestroy, WorkspaceContext {
  protected readonly acceptDe = acceptDe;
  protected readonly ayudaDe = ayudaDe;
  processId = input.required<string>();
  closed = output<void>();
  /** Modo enfoque del panel: menú oculto mientras el expediente está abierto. */
  protected readonly panel = inject(PanelLayoutService);
  /** Abierto en su propia ventana (/expediente/:id): muestra "Cerrar ventana". */
  enVentana = input(false);
  /** Etapa con la que se abre el expediente (p. ej. desde la vista del grupo). */
  etapaInicial = input<string | null>(null);
  /**
   * 'grupo': la misma vista del expediente, pero para todo el grupo — aquí se
   * configura lo común (etapas abiertas, modalidad del diagnóstico, plan) y
   * debajo de cada etapa se ve el avance de cada candidato.
   * 'individual': el expediente de un candidato; si es de un grupo, lo común
   * ya no se configura aquí sino en la vista del grupo.
   */
  modo = input<'individual' | 'grupo'>('individual');
  /** Vista del grupo: el evaluador abre el expediente de un candidato en una etapa. */
  abrirCandidato = output<{ processId: string; etapa: string }>();
  /** Expediente de un grupo: lo común (etapas abiertas, plan) se cambia en la vista del grupo. */
  verGrupo = output<string>();
  modoGrupo = computed(() => this.modo() === 'grupo');
  /** Expediente individual de un candidato con grupo: lo común lo decide la vista del grupo. */
  configEnGrupo = computed(() => !this.modoGrupo() && !!this.process()?.group);
  /** Avance de cada candidato (solo en la vista del grupo). */
  avanceGrupo = signal<AvanceGrupo | null>(null);
  /** Vista del grupo: candidatos que pidieron cambios al plan (QA-0181). */
  cambiosPlanGrupo = computed(() => (this.avanceGrupo()?.candidatos ?? []).filter(c => c.plan_cambios));
  /**
   * Embebido: solo el panel de la etapa, sin barra ni navegación — es la cara
   * de atrás de la tarjeta del candidato en la vista del grupo.
   */
  embebido = input(false);
  /** Firma registrada del evaluador (paso 0 de la vista del grupo). */
  readonly firmaSvc = inject(FirmaGuardadaService);
  /** Paso 0 de la vista del grupo: la firma del evaluador, antes de las etapas. */
  enFirma = computed(() => this.modoGrupo() && this.selected() === PASO_FIRMA);
  irAFirma() {
    this.candidatoFlip.set(null);
    this.selected.set(PASO_FIRMA);
  }
  /** Vista del grupo: evidencia de la evaluación (solo el evaluador del grupo y el Admin). */
  enEvidencia = computed(() => this.modoGrupo() && this.selected() === PASO_EVIDENCIA);
  irAEvidencia() {
    this.candidatoFlip.set(null);
    this.selected.set(PASO_EVIDENCIA);
  }
  /** El grupo ya tiene evidencia de la evaluación (palomita en la barra lateral). */
  evidenciaHecha = signal(false);
  private readonly evidenciaGrupoSvc = inject(EvidenciaGrupoService);
  private async cargarEvidenciaHecha() {
    const id = this.process()?.group_id;
    if (!this.modoGrupo() || !id || !(this.isEvaluador() || this.role() === 'ADMIN')) return;
    try { this.evidenciaHecha.set((await this.evidenciaGrupoSvc.listar(id)).evidencias.length > 0); } catch { /* sin acceso: sin palomita */ }
  }
  /** Después de guardar la firma, a la etapa en la que va el grupo. */
  async irAPrimeraEtapa() {
    const etapa = this.currentStage() ?? this.stages()[0];
    if (etapa) await this.select(etapa);
  }
  /** Vista del grupo: candidato cuya tarjeta está volteada (se califica ahí mismo). */
  candidatoFlip = signal<AvanceCandidato | null>(null);
  indiceFlip = computed(() => (this.avanceGrupo()?.candidatos ?? []).findIndex(c => c.process_id === this.candidatoFlip()?.process_id));

  async voltear(processId: string) {
    // Desde Recursos estando en el paso de la firma: primero se abre una etapa.
    if (this.enFirma() || this.enEvidencia()) await this.irAPrimeraEtapa();
    this.candidatoFlip.set(this.avanceGrupo()?.candidatos.find(c => c.process_id === processId) ?? null);
  }
  candidatoVecino(paso: number): AvanceCandidato | null {
    const lista = this.avanceGrupo()?.candidatos ?? [];
    return lista[this.indiceFlip() + paso] ?? null;
  }
  /** Al pasar al siguiente candidato se refresca la lista (lo calificado ya cuenta). */
  async moverFlip(paso: number) {
    const sig = this.candidatoVecino(paso);
    if (!sig) return;
    this.candidatoFlip.set(sig);
    await this.refrescarAvance();
  }
  async cerrarFlip() {
    this.candidatoFlip.set(null);
    await this.refrescarAvance();
  }
  private async refrescarAvance() {
    const g = this.process()?.group;
    if (!g) return;
    try { this.avanceGrupo.set(await this.processSvc.avanceGrupo(g.id)); } catch { /* se queda la lista anterior */ }
  }

  /** Engranaje de la cabecera: abre el panel de configuración (del grupo, o del candidato si no tiene grupo). */
  async irAAcceso() {
    this.accesoAbierto.set(true);
    this.avisoGrupoTexto.set('');
    this.panelFeedback.set('');
    this.resumenGrupo.set(this.process()?.group ? await this.stagesSvc.resumenGrupo(this.processId()) : null);
    setTimeout(() => document.querySelector<HTMLElement>('#pw-config .pw-config-cerrar')?.focus());
  }

  cerrarConfig() {
    this.accesoAbierto.set(false);
    setTimeout(() => document.querySelector<HTMLElement>('.pw-iconbtn[aria-controls="pw-config"]')?.focus());
  }

  private readonly auth = inject(AuthService);
  private readonly processSvc = inject(CertificationProcessService);
  private readonly inicioSvc = inject(InicioService);
  /** Candidato: estado y motivo de cada etapa según el motor de turno (null si no cargó). */
  ruta = signal<EtapaRuta[] | null>(null);
  private readonly stagesSvc = inject(StagesService);
  private readonly evidencesSvc = inject(EvidencesService);
  private readonly estandaresSvc = inject(EstandaresService);
  private readonly certificatesSvc = inject(CertificatesService);
  certificadoPdfUrl = (folio: string) => this.certificatesSvc.pdfUrl(folio);
  private readonly pdfSvc = inject(PdfService);
  private readonly pdfPreview = inject(PdfPreviewDialogService);
  private readonly confirmSvc = inject(ConfirmDialogService);
  private readonly reportsSvc = inject(ReportsService);
  private readonly documentsSvc = inject(DocumentsService);

  readonly tipoLabel = TIPO_LABEL;
  readonly diagLevels = DIAG_LEVELS;

  loading = signal(true);
  process = signal<CertificationProcessDetail | null>(null);
  /** Etapa abierta en el panel (por defecto la etapa actual). */
  selected = signal<string | null>(null);
  busy = signal(false);
  feedback = signal('');
  private readonly feedbackEl = viewChild<ElementRef<HTMLElement>>('pwFeedback');
  // QA-0026: la página se desplaza en la ventana, así que el aviso (arriba del panel) se trae a la vista al aparecer.
  private readonly mostrarFeedback = effect(() => {
    const el = this.feedbackEl()?.nativeElement;
    if (!this.feedback() || !el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 70 || r.bottom > window.innerHeight) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // 1) Derechos
  rights = signal<DerechosEstado | null>(null);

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

  // 4) Preparación (plan de evaluación)
  plan = signal<Record<string, unknown> | null>(null);
  planStart = signal(''); planEnd = signal(''); planLocation = signal(''); planModality = signal('Presencial'); planObservations = signal('');
  planActividades = signal<PlanActividad[]>([]);
  planRequerimientos = signal<PlanRequerimiento[]>([]);
  planResponsable = signal('Candidato');
  /** Versión del plan cargado (criteria._version): evita pisar lo que guardó otra persona. */
  planVersion = signal(0);
  planHorario = signal('');
  presentLugar = signal(''); presentFecha = signal(''); presentHorario = signal('');
  /** Lo escrito en el plan se guarda en el dispositivo hasta enviarlo (sin la firma). */
  readonly planBorrador = borradorDeSenales({
    planStart: this.planStart, planEnd: this.planEnd, planLocation: this.planLocation, planModality: this.planModality,
    planObservations: this.planObservations, planActividades: this.planActividades, planRequerimientos: this.planRequerimientos,
    planResponsable: this.planResponsable, planHorario: this.planHorario,
    presentLugar: this.presentLugar, presentFecha: this.presentFecha, presentHorario: this.presentHorario,
  } as Record<string, WritableSignal<unknown>>);
  planEvaluatorSignature = signal<string | null>(null);
  planComentarios = signal('');
  /** Firma del candidato al aceptar el plan: se dibuja en ese momento, solo para este documento. */
  planFirmaCandidato = signal<string | null>(null);
  planLeido = signal(false);

  /** Documentos que el candidato aún no firma con su propio trazo (cada uno se firma aparte). */
  firmasPendientes = signal<DocumentoFirmaPropia[]>([]);
  firmaPendiente: Partial<Record<DocumentoFirmaPropia, string | null>> = {};
  readonly nombreDocumento: Record<DocumentoFirmaPropia, string> = { carta_diagnostico: 'Carta de diagnóstico', plan: 'Plan de evaluación', instrumento: 'Instrumento de Evaluación', cedula: 'Cédula de Evaluación' };
  /** Un administrador reabre un plan ya acordado para cambiar sus fechas. */
  planReprogramando = signal(false);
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
  uploadingProduct = signal<string | null>(null);
  instrument = signal<ReactivoRow[]>([]);
  /** Por qué no se pudo preparar el instrumento (plan sin acordar, estándar sin reactivos…). */
  instrumentoAviso = signal('');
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
  precal = signal<Precalificacion | null>(null);

  // 7) Presentación de resultados
  cedula = signal<{ total_score: number; observations: string | null; data: CedulaCalculada } | null>(null);
  resultsPresentation = signal<Record<string, unknown> | null>(null);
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
  reposicionEvaluadores = signal<QualifiedEvaluator[]>([]);

  /** Un evaluador en "Mi certificación" ve su expediente como candidato. */
  private readonly modoCandidato = inject(ModoCandidatoService);
  role = computed(() => (this.modoCandidato.activo() ? 'CANDIDATO' : this.auth.userRole()));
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
  currentStage = computed<ProcessStage | null>(() => {
    if (this.modoGrupo()) {
      return this.stages().find(s => s.candidate_access && !this.grupoCompleto(s.stage_code))
        ?? this.stages().find(s => !this.grupoCompleto(s.stage_code)) ?? null;
    }
    return this.stages().find(s => s.status !== 'completed' && s.status !== 'skipped' && (!this.isCandidato() || s.candidate_access)) ?? null;
  });

  /** Vista del grupo: todos los candidatos completaron la etapa. */
  grupoCompleto(code: string): boolean {
    const e = this.avanceGrupo()?.etapas.find(x => x.code === code);
    const total = this.avanceGrupo()?.candidatos.length ?? 0;
    return !!e && total > 0 && e.completados === total;
  }
  grupoCompletados(code: string): number {
    return this.avanceGrupo()?.etapas.find(x => x.code === code)?.completados ?? 0;
  }
  totalGrupo = computed(() => this.avanceGrupo()?.candidatos.length ?? 0);
  /** Siguiente etapa que el evaluador todavía no le habilita al candidato. */
  nextStageToEnable = computed<ProcessStage | null>(() => this.stages().find(s => !s.candidate_access) ?? null);
  visibleCount = computed(() => this.stages().filter(s => s.candidate_access).length);
  /**
   * Lista de acceso desplegada. Cada etapa se habilita u oculta por separado:
   * el sistema no impone orden (el evaluador decide; el backend tampoco lo exige).
   */
  accesoAbierto = signal(false);
  selectedStage = computed<ProcessStage | null>(() =>
    this.stages().find(s => s.stage_code === this.selected()) ?? null);

  // ─── Navegación tipo curso (fases, búsqueda, anterior/siguiente) ─────────
  /** Pestaña de la barra lateral. */
  navTab = signal<'etapas' | 'recursos'>('etapas');
  /** Barra lateral visible; en móvil empieza cerrada y se abre como cajón. */
  navOpen = signal(typeof window === 'undefined' || window.innerWidth > 860);
  busqueda = signal('');
  private fasesAbiertas = signal<ReadonlySet<string>>(new Set());

  fases = computed(() => {
    const todas = this.stages();
    const conocidas = new Set(FASES.flatMap(f => f.codigos));
    const grupos = [...FASES, { id: 'otras', titulo: 'Otras etapas', codigos: todas.filter(e => !conocidas.has(e.stage_code)).map(e => e.stage_code) }];
    return grupos.map(f => {
      const etapas = todas.filter(e => f.codigos.includes(e.stage_code));
      const hechas = etapas.filter(e => e.status === 'completed' || e.status === 'skipped').length;
      return { id: f.id, titulo: f.titulo, etapas, hechas, pct: etapas.length ? Math.round(hechas / etapas.length * 100) : 0 };
    }).filter(f => f.etapas.length);
  });
  faseDe = computed(() => this.fases().find(f => f.etapas.some(e => e.stage_code === this.selected())) ?? null);
  private indiceSel = computed(() => this.stages().findIndex(s => s.stage_code === this.selected()));
  etapaAnterior = computed(() => this.stages()[this.indiceSel() - 1] ?? null);
  etapaSiguiente = computed(() => this.indiceSel() >= 0 ? this.stages()[this.indiceSel() + 1] ?? null : null);

  // La fase de la etapa abierta se despliega sola, como el módulo actual de un curso.
  private readonly abrirFaseActual = effect(() => {
    const f = this.faseDe();
    if (f) this.fasesAbiertas.update(a => a.has(f.id) ? a : new Set([...a, f.id]));
  });

  numeroDe(stage: ProcessStage): number { return this.stages().indexOf(stage) + 1; }

  /** Códigos fusionados: la etapa nueva y la vieja cuentan como la misma. */
  private static readonly EQUIVALENTES: Record<string, string[]> = {
    RECOPILACION_EVIDENCIAS: ['RECOPILACION_EVIDENCIAS', 'INSTRUMENTO_EVALUACION'],
    PREPARACION_EVALUACION: ['PREPARACION_EVALUACION', 'PLAN_EVALUACION'],
  };

  /**
   * La etapa ya está completa. Es lo que el backend exige antes de ciertas
   * acciones (p. ej. pre-calificar pide cerrar la recopilación), así que la
   * pantalla lo usa para no ofrecerlas antes de tiempo.
   */
  etapaCompleta(code: string): boolean {
    const codigos = ProcessWorkspaceComponent.EQUIVALENTES[code] ?? [code];
    return this.stages().some(s => codigos.includes(s.stage_code) && (s.status === 'completed' || s.status === 'skipped'));
  }

  /** Abre la etapa con ese código (para los avisos "primero completa…"). */
  irAEtapa(code: string) {
    const codigos = ProcessWorkspaceComponent.EQUIVALENTES[code] ?? [code];
    void this.irA(this.stages().find(s => codigos.includes(s.stage_code)) ?? null);
  }

  /** Con búsqueda activa, cada fase muestra solo sus coincidencias y se despliega. */
  etapasVisibles(etapas: ProcessStage[]): ProcessStage[] {
    const q = normalizar(this.busqueda().trim());
    return q ? etapas.filter(e => normalizar(this.info(e.stage_code).label).includes(q)) : etapas;
  }
  faseAbierta(id: string, etapas: ProcessStage[]): boolean {
    return this.busqueda().trim() ? this.etapasVisibles(etapas).length > 0 : this.fasesAbiertas().has(id);
  }
  toggleFase(id: string) {
    this.fasesAbiertas.update(a => { const n = new Set(a); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  /** Apartado de la etapa 5 elegido en la lista (5.1 Examen / 5.2 Subir evidencias). */
  subEtapa = signal<string | null>(null);

  /** Subapartado de una etapa (5.1 Examen, 5.2 Subir evidencias): abre la etapa y baja a esa sección. */
  async irASub(stage: ProcessStage, seccion: string) {
    if (this.selected() !== stage.stage_code) await this.irA(stage);
    else if (typeof window !== 'undefined' && window.innerWidth <= 860) this.navOpen.set(false);
    this.subEtapa.set(seccion);
    setTimeout(() => document.getElementById(seccion)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
  }

  /** Abre una etapa desde la barra lateral; en móvil cierra el cajón. */
  async irA(stage: ProcessStage | null) {
    if (!stage) return;
    this.subEtapa.set(null);
    await this.select(stage);
    if (typeof window !== 'undefined' && window.innerWidth <= 860) this.navOpen.set(false);
    if (typeof window !== 'undefined') document.querySelector('.pw-content')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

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
      const criterio = criterioDeCodigo(codigo);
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

  /** Encabezado del puntaje: porcentaje redondo y dónde va respecto al mínimo (el juicio lo emite el evaluador). */
  scoreEstado = computed(() => {
    const s = this.liveScore();
    const pct = Math.round(s.pct);
    if (!s.answered) return { pct, tono: 'neutro', texto: 'Sin calificar' };
    if (s.minimo == null) return { pct, tono: 'neutro', texto: 'Sin mínimo definido' };
    return s.obtained >= s.minimo
      ? { pct, tono: 'ok', texto: 'Arriba del mínimo' }
      : { pct, tono: 'bajo', texto: 'Debajo del mínimo' };
  });

  productsDelivered = computed(() => this.products().filter(p => p.entregado).length);
  /**
   * Lo que falta para cerrar la recopilación, con las mismas reglas que
   * completeEvidenceStage en el backend. Vacío = ya se puede cerrar.
   */
  faltasCierreEvidencias = computed<string[]>(() => {
    const faltas: string[] = [];
    const sinEntregar = this.products().filter(p => !p.entregado);
    if (sinEntregar.length) faltas.push(`Faltan productos por entregar: ${sinEntregar.map(p => p.producto).join(', ')}.`);
    const porValidar = this.evidences().filter(e => e.status === 'pendiente' && !['diagnostico', 'documento_firmado'].includes(e.evidence_type ?? '')).length;
    if (porValidar) faltas.push(`Hay ${porValidar} evidencia(s) pendiente(s) de validar.`);
    return faltas;
  });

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
  /** Lo que el candidato pidió cambiar del plan (se borra al reenviarlo). */
  planCambios = computed(() => (this.plan()?.['criteria'] as { cambios_solicitados?: { comentarios: string | null } } | undefined)?.cambios_solicitados ?? null);
  surveyComplete = computed(() => {
    const def = this.survey();
    return !!def && def.questions.every(q => !!this.surveyAnswers()[q.key]);
  });
  /** Trámite vigente del expediente (uno rechazado no cuenta). */
  tramite = computed<CertificateRequest | null>(() =>
    this.certRequests().find(r => r.status !== 'rechazada' && r.status !== 'cancelada') ?? null);

  async ngOnInit() {
    // La etapa pedida en la URL solo vale si es de este mismo expediente.
    const dentroDelPanel = !this.enVentana() && !this.embebido();
    const mismoExp = !dentroDelPanel || this.panel.param('exp') === this.processId();
    // La vista del grupo no lleva ?exp: su etapa en la URL vale mientras no haya un expediente abierto.
    const etapaDeUrl = mismoExp || (this.modoGrupo() && !this.panel.param('exp'));
    const etapaUrl = this.etapaInicial() ?? (etapaDeUrl ? this.panel.param('etapa') : null);
    if (dentroDelPanel) {
      this.panel.abrirExpediente();
      // En la URL, para que una recarga vuelva a este expediente (la vista del grupo no se guarda ahí).
      if (!this.modoGrupo()) this.panel.fijarParams({ exp: this.processId(), ...(mismoExp ? {} : { etapa: null }) });
    }
    await this.load();
    const accessible = this.stages().filter(s => !this.isCandidato() || s.candidate_access);
    const pedida = etapaUrl ? accessible.find(s => s.stage_code === etapaUrl) : undefined;
    const current = pedida ?? this.currentStage() ?? accessible[accessible.length - 1] ?? this.stages()[0] ?? null;
    // Vista del grupo: si el evaluador aún no registra su firma, empieza por ahí (paso 0).
    if (this.modoGrupo() && this.canActEvaluador() && !pedida) {
      await this.firmaSvc.cargar();
      if (this.firmaSvc.habilitada() && !this.firmaSvc.firma()) { this.irAFirma(); return; }
    }
    if (current) await this.select(current);
  }

  /** Botón Recargar: trae lo último del expediente (o del grupo) sin salir de la etapa abierta. */
  async recargar() {
    if (!(await this.confirmarSalida())) return;
    await this.load();
    const s = this.selected();
    if (s) await this.loadPanel(s);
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
    if (this.modoGrupo() && data?.group) {
      const [avance, resumen] = await Promise.all([
        this.processSvc.avanceGrupo(data.group.id).catch(() => null),
        this.stagesSvc.resumenGrupo(this.processId()),
      ]);
      this.avanceGrupo.set(avance);
      this.resumenGrupo.set(resumen);
      void this.cargarEvidenciaHecha();
    }
    this.loading.set(false);

    if (this.isCandidato()) {
      // Sin la ruta, el stepper sigue funcionando con el permiso de cada etapa.
      this.inicioSvc.ruta(this.processId()).then(r => this.ruta.set(r.ruta), () => this.ruta.set(null));
      this.stagesSvc.firmasPendientes(this.processId()).then(p => this.firmasPendientes.set(p));
      // "Tu siguiente paso" lee el plan aunque la etapa abierta en pantalla sea otra (QA-0179).
      const cur = this.currentStage()?.stage_code;
      if (cur === 'PREPARACION_EVALUACION' || cur === 'PLAN_EVALUACION') {
        this.stagesSvc.getPlan(this.processId()).then(p => this.plan.set(p));
      }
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

  /** Estado y motivo de la etapa para el candidato. */
  rutaDe(stage: ProcessStage): EtapaRuta | null {
    return this.ruta()?.find(r => r.codigo === stage.stage_code) ?? null;
  }

  stageState(stage: ProcessStage): 'done' | 'current' | 'locked' | 'open' {
    if (this.modoGrupo()) {
      if (this.grupoCompleto(stage.stage_code)) return 'done';
      return this.currentStage()?.id === stage.id ? 'current' : 'open';
    }
    if (stage.status === 'completed' || stage.status === 'skipped') return 'done';
    if (this.isCandidato() && (!stage.candidate_access || this.rutaDe(stage)?.estado === 'bloqueada')) return 'locked';
    if (this.currentStage()?.id === stage.id) return 'current';
    return 'open';
  }

  isAlwaysVisible(stage: ProcessStage): boolean {
    return stage.stage_code === 'DERECHOS_OBLIGACIONES';
  }

  /** El evaluador (o admin) da o quita permiso al candidato para ver una etapa. */
  /**
   * Modo grupo: en un expediente con grupo, lo que se configura aquí (etapas
   * abiertas, diagnóstico, plan y avisos) es para todo el grupo, sin
   * excepciones. Evidencias, firmas, juicio y resultados son de cada quien.
   */
  grupoDelExpediente = computed(() => this.process()?.group ?? null);
  resumenGrupo = signal<ResumenGrupo | null>(null);
  avisoGrupoTexto = signal('');
  panelFeedback = signal('');

  async doToggleCandidateAccess(stage: ProcessStage, event?: Event) {
    event?.stopPropagation();
    if (this.isAlwaysVisible(stage)) return;
    const enabled = !stage.candidate_access;
    this.busy.set(true);
    const res = await this.stagesSvc.setStageCandidateAccess(this.processId(), stage.stage_code, enabled);
    this.busy.set(false);
    if (!res.ok) {
      this.panelFeedback.set(res.error ?? 'No se pudo cambiar la etapa.');
      if (this.modoGrupo()) this.feedback.set(res.error ?? 'No se pudo cambiar la etapa.');
      return;
    }
    await this.load();
    const ahora = this.stages().find(s => s.stage_code === stage.stage_code);
    // Si el servidor no guardó el cambio, decirlo en vez de aparentar que funcionó.
    if (ahora && !!ahora.candidate_access !== enabled) {
      this.panelFeedback.set('El servidor no guardó el cambio. Revisa que se haya corrido supabase_visibilidad_grupo.sql y que el backend se haya reiniciado.');
      return;
    }
    const etapa = this.info(stage.stage_code).label;
    const quien = this.grupoDelExpediente() ? `todo el grupo «${this.grupoDelExpediente()!.name}»` : 'el candidato';
    const msg = enabled ? `✅ «${etapa}» ya la ve ${quien}.` : `«${etapa}» quedó oculta para ${quien}.`;
    this.panelFeedback.set(msg);
    if (this.modoGrupo()) this.feedback.set(msg);
  }

  async enviarAvisoGrupo() {
    const texto = this.avisoGrupoTexto().trim();
    if (texto.length < 3) { this.panelFeedback.set('Escribe el aviso.'); return; }
    this.busy.set(true);
    const r = await this.stagesSvc.avisoGrupo(this.processId(), texto);
    this.busy.set(false);
    if (!r.ok || !r.data) { this.panelFeedback.set(r.error ?? 'No se pudo enviar el aviso.'); return; }
    this.avisoGrupoTexto.set('');
    this.panelFeedback.set(`✅ Aviso enviado a ${r.data.enviados} ${r.data.enviados === 1 ? 'candidato' : 'candidatos'} del grupo.`);
  }

  /** Mensaje tras guardar algo del grupo: a cuántos se aplicó y quién quedó pendiente y por qué. */
  conGrupo(base: string) {
    return (data: unknown) => {
      const g = (data as { grupo?: ResultadoGrupo } | null)?.grupo;
      if (!g) return base;
      const pend = g.pendientes.length ? ` Pendientes: ${g.pendientes.map(p => `${p.nombre} — ${p.motivo}`).join(' · ')}` : '';
      return `${base} Se aplicó a ${g.aplicados} del grupo «${g.nombre}».${pend}`;
    };
  }

  statusLabel(status: string): string { return estadoProceso(status); }

  /** Mensaje "¿qué sigue?" para el candidato, según la etapa actual. */
  candidateNextStep = computed<string>(() => {
    const cur = this.currentStage();
    // Un TNC no tramita certificado: su proceso termina con la ratificación.
    if (this.process()?.status === 'AUN_NO_COMPETENTE' && (!cur || ['TRAMITE_CERTIFICADO', 'ENCUESTA_PROCESO_CERTIFICACION'].includes(cur.stage_code))) {
      return 'Tu proceso concluyó como «todavía no competente». Revisa las recomendaciones de tu evaluador; puedes volver a evaluarte con un nuevo grupo.';
    }
    if (!cur) {
      if (this.myCertificate()) return '¡Felicidades! Tu certificado ya fue entregado.';
      if (this.stages().some(s => !s.candidate_access)) return 'Te avisaremos cuando se habilite la siguiente etapa.';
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
        if (this.planStatus() === 'propuesto') return 'Revisa tu plan de evaluación y confirma si estás de acuerdo.';
        return this.planCambios() ? 'Pediste cambios a tu plan; tu evaluador lo está ajustando.' : 'Tu evaluador está preparando tu plan de evaluación.';
      case 'RECOPILACION_EVIDENCIAS': {
        const total = this.products().length;
        if (total && this.productsDelivered() < total) return `Sube tus productos: llevas ${this.productsDelivered()} de ${total}.`;
        return 'Tu evaluador está revisando tus evidencias.';
      }
      case 'EMISION_JUICIO': return 'Tu evaluador está aplicando el instrumento de evaluación y emitirá tu juicio de competencia.';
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
    if (!this.embebido()) this.panel.fijarParams({ etapa: stage.stage_code });
    // Vista del grupo: al cambiar de etapa se vuelve a la lista de todos.
    if (this.modoGrupo()) this.candidatoFlip.set(null);
    this.feedback.set('');
    await this.loadPanel(stage.stage_code);
  }

  /** Vista del grupo: modalidad del diagnóstico elegida para todo el grupo. */
  modalidadGrupo = computed(() => this.resumenGrupo()?.diagnostico_modalidad ?? null);

  private async loadPanel(stageCode: string) {
    // Vista del grupo: solo se configura el diagnóstico y el plan; lo demás es de cada candidato.
    if (this.modoGrupo() && !['DIAGNOSTICO', 'PREPARACION_EVALUACION', 'PLAN_EVALUACION'].includes(stageCode)) return;
    const id = this.processId();
    switch (stageCode) {
      case 'DERECHOS_OBLIGACIONES':
        this.rights.set(await this.stagesSvc.getRights(id));
        break;
      case 'DIAGNOSTICO': {
        const d = await this.stagesSvc.getDiagnostic(id);
        this.diagnostic.set(d);
        if (d) {
          if (d['result']) this.diagResult.set(String(d['result']));
          this.diagObservations.set(String(d['observations'] ?? ''));
          const data = (d['data'] as Record<string, unknown>) ?? {};
          this.diagDecision.set((data['decision'] as any) ?? '');
          // Sin firma guardada se conserva la que ya puso el recuadro (firma registrada del evaluador).
          this.diagEvaluatorSignature.set((data['evaluator_signature'] as string) ?? this.diagEvaluatorSignature());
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
        const [products, evidences, plan] = await Promise.all([this.stagesSvc.getRequiredProducts(id), this.evidencesSvc.list(id), this.stagesSvc.getPlan(id), this.loadGuias()]);
        this.products.set(products);
        this.evidences.set(evidences);
        this.plan.set(plan);
        break;
      }
      case 'EMISION_JUICIO':
      case 'CEDULA_EVALUACION': {
        // El instrumento (IEC) se aplica aquí, justo antes de emitir el juicio.
        if (this.canActEvaluador()) await this.loadInstrument();
        const [judgment, preview, readiness, cedula, precal] = await Promise.all([
          this.stagesSvc.getJudgment(id),
          this.canActEvaluador() ? this.stagesSvc.previewCedula(id) : Promise.resolve(null),
          this.canActEvaluador() ? this.stagesSvc.checkReadiness(id) : Promise.resolve(null),
          this.stagesSvc.getCedula(id),
          this.canActEvaluador() ? this.stagesSvc.getPrecalificacion(id) : Promise.resolve(null),
        ]);
        this.precal.set(precal);
        this.judgment.set(judgment);
        this.cedulaPreview.set(preview);
        this.readiness.set(readiness);
        this.cedula.set(cedula);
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

  /** 5.1 Examen: cuestionarios con liga a su formulario en línea. */
  examenesEnLinea = computed(() => this.guiasDeTipo('cuestionario').filter(g => !!g.url_formulario));

  guiasDeTipo(tipo: InstrumentoTipo): GuiaObservacion[] {
    return this.guias().filter(g => (g.tipo ?? 'guia_observacion') === tipo);
  }

  async run(action: () => Promise<{ ok: boolean; data?: unknown; error?: string }>, successMsg: string | ((data: unknown) => string)) {
    this.busy.set(true);
    this.feedback.set('');
    const res = await action();
    if (res.ok) {
      // Se recarga antes de avisar: si no, el ✅ convive unos segundos con el estado viejo (QA-0179).
      try {
        await this.load();
        const code = this.selected();
        if (code) await this.loadPanel(code);
      } finally {
        this.busy.set(false);
      }
      this.feedback.set(typeof successMsg === 'function' ? successMsg(res.data) : successMsg);
    } else {
      this.busy.set(false);
      this.feedback.set(res.error ?? 'Ocurrió un error.');
    }
    return res.ok;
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
    await this.run(() => this.stagesSvc.startDiagnostic(this.processId(), modality), this.conGrupo(modality === 'presencial' ? '✅ Modalidad: presencial.' : '✅ Modalidad: en línea.'));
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
    const faltan = this.diagQuestions().flatMap((q, i) => {
      const a = draft[q.id] ?? {};
      const ok = q.type === 'opcion_multiple' ? !!a.selected_option_id
        : q.type === 'unir_reactivos' ? q.options.every(o => !!a.matchByRight?.[o.id])
        : !!a.text?.trim();
      return ok ? [] : [i + 1];
    });
    if (faltan.length) { this.feedback.set(`Responde todas las preguntas antes de enviar (${faltan.length === 1 ? 'falta la pregunta' : 'faltan las preguntas'} ${faltan.join(', ')}).`); return; }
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

  /** Archivo elegido si cumple la política de evidencias; si no, avisa y limpia el campo. */
  private archivoEvidencia(e: Event): File | null {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    const motivo = file && validarArchivo(file, 'evidencia');
    if (motivo) { input.value = ''; this.feedback.set(motivo); return null; }
    return file;
  }

  onDiagPhotoSelected(e: Event) {
    this.diagPhotoFile = this.archivoEvidencia(e);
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
      this.pdfPreview.open({
        title: 'Evaluación Diagnóstica',
        blobUrl: url,
        fileName: this.nombreArchivoPdf('Evaluación Diagnóstica'),
      });
    } catch {
      this.feedback.set('No se pudo generar el PDF del diagnóstico.');
    }
  }

  /** "Documento - Código Estándar - Candidato": el nombre con que se descarga el PDF. */
  private nombreArchivoPdf(documento: string): string {
    const p = this.process();
    const estandar = [p?.estandar?.codigo, p?.estandar?.nombre].filter(Boolean).join(' ');
    return nombrePdf(documento, estandar, p?.participant?.full_name);
  }

  /** Abre en vista previa un formato de la ECE generado por el backend. */
  async doViewFormato(formato: PdfFormato) {
    try {
      const url = await this.pdfSvc.getFormatoBlobUrl(formato, this.processId(), this.auth.getToken());
      this.pdfPreview.open({
        title: PDF_TITULOS[formato],
        blobUrl: url,
        fileName: this.nombreArchivoPdf(PDF_TITULOS[formato]),
      });
    } catch {
      this.feedback.set(`No se pudo generar: ${PDF_TITULOS[formato]}.`);
    }
  }

  // ─── 4) Preparación de la evaluación ─────────────────────────────────────
  private loadPlanCriteria(p: Record<string, unknown> | null) {
    const c = (p?.['criteria'] ?? {}) as Record<string, any>;
    this.planActividades.set(c['actividades']?.length ? c['actividades'] : this.actividadesDelInstrumento());
    this.planRequerimientos.set(c['requerimientos'] ?? []);
    this.planResponsable.set(c['responsable_insumos'] ?? 'Candidato');
    this.planVersion.set(Number(c['_version'] ?? 0));
    this.planHorario.set(c['evaluacion']?.horario ?? '');
    this.presentLugar.set(c['presentacion']?.lugar ?? '');
    this.presentFecha.set(c['presentacion']?.fecha ?? '');
    this.presentHorario.set(c['presentacion']?.horario ?? '');
    // Sin firma guardada se conserva la que ya puso el recuadro: antes la borraba y el plan "no estaba firmado".
    this.planEvaluatorSignature.set(c['evaluator_signature'] ?? this.planEvaluatorSignature());
    // La versión va en la clave: un borrador hecho sobre un plan que ya cambió no se aplica.
    if (this.canActEvaluador()) void this.planBorrador.iniciar(`plan:${this.processId()}:v${this.planVersion()}`);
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
    const criterio = r?.criterio || criterioDeCodigo(codigo);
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
    // QA-0132: quien ya aceptó conserva el plan anterior; el evaluador debe saberlo antes de reenviar.
    if (submit && this.modoGrupo()) await this.refrescarAvance();
    const candidatos = submit && this.modoGrupo() && !this.isAdmin() ? this.avanceGrupo()?.candidatos ?? [] : [];
    const yaAceptaron = candidatos.filter(c => c.plan === 'aprobado').map(c => c.nombre);
    if (yaAceptaron.length) {
      const uno = yaAceptaron.length === 1;
      const quien = `${yaAceptaron.join(', ')} ya ${uno ? 'aceptó' : 'aceptaron'} el plan anterior y lo ${uno ? 'conservará' : 'conservarán'}.`;
      const admin = 'Para cambiarle el plan a quien ya aceptó, pídelo a la administración.';
      if (yaAceptaron.length === candidatos.length) { this.feedback.set(`No se envió: ${quien} ${admin}`); return; }
      if (!(await this.confirmSvc.ask({
        title: 'Reenviar plan al grupo',
        message: `${quien} El cambio solo llegará a los demás, que deberán aceptarlo de nuevo. ${admin}`,
        confirmText: 'Enviar a los demás', unPaso: true,
      }))) return;
    }
    const claveBorrador = this.planBorrador.clave;
    const ok = await this.run(() => this.stagesSvc.savePlan(this.processId(), {
      planned_start: this.planStart() || undefined, planned_end: this.planEnd() || undefined,
      location: this.planLocation() || undefined, modality: this.planModality() || undefined,
      observations: this.planObservations() || undefined, submit, version: this.planVersion(),
      criteria: {
        actividades: this.planActividades(),
        requerimientos: this.planRequerimientos().filter(r => r.requerimiento.trim()),
        responsable_insumos: this.planResponsable(),
        evaluacion: { lugar: this.planLocation(), fecha: this.planStart(), horario: this.planHorario() },
        presentacion: { lugar: this.presentLugar(), fecha: this.presentFecha(), horario: this.presentHorario() },
        evaluator_signature: this.planEvaluatorSignature(),
      },
    }), this.conGrupo(submit ? '✅ Plan enviado. Queda acordado cuando cada candidato lo acepte.' : '✅ Borrador guardado.'));
    if (ok) await this.planBorrador.enviado(claveBorrador);
    this.planReprogramando.set(false);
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
    if (accepted && (!this.planLeido() || !this.planFirmaCandidato())) { this.feedback.set('Marca que leíste el plan y fírmalo en el recuadro.'); return; }
    await this.run(() => this.stagesSvc.respondPlan(this.processId(), accepted, this.planComentarios() || undefined, accepted ? this.planFirmaCandidato()! : undefined),
      accepted ? '✅ Plan de evaluación acordado.' : 'Tu evaluador recibirá tus comentarios.');
  }

  async doFirmarPendiente(doc: DocumentoFirmaPropia) {
    const firma = this.firmaPendiente[doc];
    if (!firma) { this.feedback.set(`Dibuja tu firma del ${this.nombreDocumento[doc].toLowerCase()}.`); return; }
    const ok = await this.run(() => this.stagesSvc.firmarDocumento(this.processId(), doc, firma), `✅ ${this.nombreDocumento[doc]} firmado.`);
    if (ok) { delete this.firmaPendiente[doc]; this.firmasPendientes.set(await this.stagesSvc.firmasPendientes(this.processId())); }
  }

  // ─── 5) Recopilación de evidencias: productos ────────────────────────────
  onProductFileSelected(guiaId: string, e: Event) {
    this.productFiles[guiaId] = this.archivoEvidencia(e);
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

  async doReviewEvidence(evidenceId: string, status: 'validada' | 'rechazada' | 'requiere_correccion', fileName = '') {
    let notes: string | undefined;
    if (status !== 'validada') {
      // El motivo es lo que el candidato lee para corregir: sin él no se rechaza.
      const motivo = await this.confirmSvc.pedirTexto({
        title: 'Rechazar evidencia',
        message: `El candidato verá este motivo junto a «${fileName || 'su archivo'}» y en su aviso. Dile qué debe corregir.`,
        placeholder: 'Ej. El documento está incompleto: falta la firma del responsable.',
        requerido: true, confirmText: 'Rechazar evidencia',
      });
      if (!motivo?.trim()) return;
      notes = motivo.trim();
    }
    this.busy.set(true);
    const r = await this.evidencesSvc.revisar(this.processId(), evidenceId, status, notes);
    this.busy.set(false);
    if (r.ok) await this.loadPanel('RECOPILACION_EVIDENCIAS');
    else this.feedback.set(r.error ?? 'No se pudo actualizar la evidencia.');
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

  /** Evidencias sueltas (sin producto asociado): históricas, fotos de la evaluación o del flujo anterior. */
  otherEvidences = computed(() => this.evidences().filter(e => !e.guia_id && e.evidence_type !== 'diagnostico'));

  // ─── 5) Recopilación de evidencias: instrumento ──────────────────────────
  private async loadInstrument() {
    let rows = await this.stagesSvc.getInstrument(this.processId());
    this.instrumentoAviso.set('');
    // Se prepara solo la primera vez que el evaluador abre la etapa. No depende
    // de que el plan esté cargado en pantalla (en la tarjeta del grupo solo se
    // carga esta etapa): el backend valida que el plan esté acordado.
    if (!rows.length) {
      const init = await this.stagesSvc.initInstrument(this.processId());
      if (init.ok) rows = await this.stagesSvc.getInstrument(this.processId());
      else this.instrumentoAviso.set(init.error ?? 'No se pudo preparar el instrumento.');
    }
    this.instrument.set(rows);
    this.rowSave.set({});
    this.baterias.set({});
    const firstPending = this.instrumentGroups().find(g => g.rows.some(r => r.respuesta === null));
    this.activeGroupKey.set((firstPending ?? this.instrumentGroups()[0])?.key ?? null);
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
      this.programarResumen();
    });
  }

  private resumenTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * QA-0076: el resumen del IEC (puntaje y "ya se puede pre-calificar") solo se
   * cargaba al abrir la etapa; tras calificar seguía en 0/7 hasta recargar.
   * Se recalcula cuando ya no quedan guardados en curso.
   */
  private programarResumen() {
    if (this.resumenTimer) clearTimeout(this.resumenTimer);
    this.resumenTimer = setTimeout(async () => {
      this.resumenTimer = null;
      if (this.saveQueue.size || !this.canActEvaluador()) return;
      const id = this.processId();
      const [preview, readiness] = await Promise.all([this.stagesSvc.previewCedula(id), this.stagesSvc.checkReadiness(id)]);
      if (id !== this.processId()) return;
      this.cedulaPreview.set(preview);
      this.readiness.set(readiness);
    }, 400);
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

  /** En móvil la lista de etapas es un cajón sobre el contenido: Escape lo cierra, como el velo. */
  @HostListener('document:keydown.escape')
  onEscape() {
    if (this.navOpen() && typeof window !== 'undefined' && window.innerWidth <= 860) this.navOpen.set(false);
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent) {
    if (this.unsavedCount() > 0) event.preventDefault();
  }

  ngOnDestroy() {
    if (!this.enVentana() && !this.embebido()) {
      this.panel.cerrarExpediente();
      // Al cerrar se quita de la URL (solo si sigue siendo este expediente).
      if (this.panel.param('exp') === this.processId()) this.panel.fijarParams({ exp: null, etapa: null });
    }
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
      this.pdfPreview.open({ title: 'Ficha de registro', blobUrl: url, fileName: this.nombreArchivoPdf('Ficha de Registro') });
    } catch {
      this.feedback.set('No se pudo generar la ficha de registro.');
    }
  }

  // ─── Encuesta (la usan Resultados y la Encuesta del proceso) ──────────────
  surveyReady(): boolean {
    if (!this.surveyComplete()) {
      // QA-0186: decir cuáles faltan, igual que en el diagnóstico (QA-0178).
      const faltan = (this.survey()?.questions ?? []).flatMap((q, i) => this.surveyAnswers()[q.key] ? [] : [i + 1]);
      this.feedback.set(`Responde todas las preguntas de la encuesta (${faltan.length === 1 ? 'falta la pregunta' : 'faltan las preguntas'} ${faltan.join(', ')}).`);
      return false;
    }
    if (!this.surveyFecha()) { this.feedback.set('Indica la fecha de la encuesta.'); return false; }
    if (!this.surveyFirma()) { this.feedback.set('Firma la encuesta antes de enviarla.'); return false; }
    return true;
  }

  async close() {
    if (await this.confirmarSalida()) this.closed.emit();
  }
}
