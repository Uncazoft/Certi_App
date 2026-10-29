import { Component, inject, signal, computed, input, output, OnInit } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { CertificationProcessService, CertificationProcessDetail, ProcessStage } from '../../core/services/certification-process.service';
import {
  StagesService, Readiness, ReactivoRow, DiagnosticQuestion, DiagnosticAnswer,
  RequiredProduct, CedulaCalculada, InstrumentoTipo,
} from '../../core/services/stages.service';
import { EvidencesService, Evidence } from '../../core/services/evidences.service';
import { EstandaresService, GuiaObservacion } from '../../core/services/estandares.service';
import { CertificatesService, CertificateRequest } from '../../core/services/certificates.service';
import { PdfService } from '../../core/services/pdf.service';
import { PdfPreviewDialogService } from '../pdf-preview-dialog/pdf-preview-dialog.service';
import { SignaturePadComponent } from '../signature-pad/signature-pad.component';
import { ConfirmDialogService } from '../confirm-dialog/confirm-dialog.service';

interface DiagOptionDraft { id: string; text: string; left: string; right: string }
interface DiagAnswerDraft { selected_option_id?: string; text?: string; matchByRight?: Record<string, string> }

/** Quién tiene la acción en cada etapa — se muestra como etiqueta en el stepper. */
type StageActor = 'candidato' | 'evaluador' | 'ambos' | 'admin';

interface StageInfo { label: string; short: string; actor: StageActor; description: string }

/** Las 8 etapas del Proceso General de certificación (alineación CONOCER). */
const STAGE_INFO: Record<string, StageInfo> = {
  DERECHOS_OBLIGACIONES: { label: 'Derechos y obligaciones', short: 'Derechos', actor: 'candidato',
    description: 'Conoce y acepta tus derechos y obligaciones como candidato.' },
  DIAGNOSTICO: { label: 'Diagnóstico', short: 'Diagnóstico', actor: 'ambos',
    description: 'Examen diagnóstico oficial del estándar: identifica qué tan preparado estás.' },
  CARTA_COMPROMISO: { label: 'Carta compromiso', short: 'Compromiso', actor: 'candidato',
    description: 'Firma tu compromiso de participar en el proceso de evaluación.' },
  PREPARACION_EVALUACION: { label: 'Preparación de la evaluación', short: 'Preparación', actor: 'evaluador',
    description: 'Fecha, lugar y modalidad de la evaluación, y lo que se te va a evaluar.' },
  RECOPILACION_EVIDENCIAS: { label: 'Recopilación de evidencias', short: 'Evidencias', actor: 'ambos',
    description: 'Entrega tus productos y el evaluador aplica el instrumento de evaluación.' },
  EMISION_JUICIO: { label: 'Emisión de juicio', short: 'Juicio', actor: 'evaluador',
    description: 'Se genera la cédula de evaluación y se emite el juicio de competencia.' },
  PRESENTACION_RESULTADOS: { label: 'Presentación de resultados', short: 'Resultados', actor: 'ambos',
    description: 'Revisa tu cédula, manifiesta tu conformidad y responde la encuesta.' },
  TRAMITE_CERTIFICADO: { label: 'Trámite de certificado', short: 'Certificado', actor: 'admin',
    description: 'Emisión de tu certificado de competencia.' },
  // Etapas fusionadas (solo aparecen si la migración aún no se corre)
  PLAN_EVALUACION: { label: 'Plan de evaluación', short: 'Plan', actor: 'evaluador', description: '' },
  INSTRUMENTO_EVALUACION: { label: 'Instrumento de evaluación', short: 'Instrumento', actor: 'evaluador', description: '' },
  CEDULA_EVALUACION: { label: 'Cédula de evaluación', short: 'Cédula', actor: 'evaluador', description: '' },
  ENCUESTA_SATISFACCION: { label: 'Encuesta de satisfacción', short: 'Encuesta', actor: 'candidato', description: '' },
  ENCUESTA_PROCESO_CERTIFICACION: { label: 'Encuesta del proceso', short: 'Encuesta', actor: 'candidato', description: '' },
};

/** Etapas del flujo anterior que ahora viven dentro de otras (no se muestran). */
const MERGED_STAGES = ['PLAN_EVALUACION', 'INSTRUMENTO_EVALUACION', 'CEDULA_EVALUACION', 'ENCUESTA_SATISFACCION', 'ENCUESTA_PROCESO_CERTIFICACION'];

const TIPO_LABEL: Record<InstrumentoTipo, string> = {
  guia_observacion: 'Guía de observación · Desempeño',
  lista_cotejo: 'Lista de cotejo · Producto',
  cuestionario: 'Cuestionario · Conocimientos',
};

/** Grupo del instrumento aplicado: un instrumento (guía/lista/cuestionario) con sus reactivos. */
interface InstrumentGroup {
  key: string; titulo: string; tipo: InstrumentoTipo; producto: string | null; instrucciones: string | null; rows: ReactivoRow[];
}

@Component({
  selector: 'app-process-workspace',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, SignaturePadComponent],
  templateUrl: './process-workspace.component.html',
  styleUrl: './process-workspace.component.css',
})
export class ProcessWorkspaceComponent implements OnInit {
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

  readonly tipoLabel = TIPO_LABEL;

  loading = signal(true);
  process = signal<CertificationProcessDetail | null>(null);
  /** Etapa abierta en el panel (por defecto la etapa actual). */
  selected = signal<string | null>(null);
  busy = signal(false);
  feedback = signal('');

  // 1) Derechos
  rights = signal<{ accepted: boolean; content: Record<string, unknown> } | null>(null);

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

  // 3) Carta compromiso
  commitment = signal<Record<string, unknown> | null>(null);

  // 4) Preparación (plan de evaluación)
  plan = signal<Record<string, unknown> | null>(null);
  planStart = signal(''); planEnd = signal(''); planLocation = signal(''); planModality = signal('Presencial'); planObservations = signal('');
  /** Estructura del instrumento del EC (para mostrar "lo que se te va a evaluar"). */
  guias = signal<GuiaObservacion[]>([]);

  // 5) Recopilación de evidencias
  products = signal<RequiredProduct[]>([]);
  evidences = signal<Evidence[]>([]);
  productFiles: Record<string, File | null> = {};
  uploadingProduct = signal<string | null>(null);
  instrument = signal<ReactivoRow[]>([]);
  instrumentDirty = signal(false);
  /** Secciones del instrumento con cambios sin guardar (por id de guía). */
  dirtyGroups = signal<Set<string>>(new Set());
  savingGroup = signal<string | null>(null);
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

  // 7) Presentación de resultados
  cedula = signal<{ total_score: number; observations: string | null; data: CedulaCalculada } | null>(null);
  resultsPresentation = signal<Record<string, unknown> | null>(null);
  presentObservations = signal('');
  candidateAgrees = signal<boolean | null>(null);
  candidateComments = signal('');
  surveyAnswers = signal<Record<string, string>>({});

  // 8) Trámite
  certRequests = signal<CertificateRequest[]>([]);
  myCertificate = signal<{ folio: string; status: string } | null>(null);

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
      DICTAMEN: 'Dictamen emitido', RESULTADOS: 'Resultados presentados', TRAMITE: 'Trámite de certificado',
      EMISION: 'Certificado emitido', CIERRE: 'Cerrado', AUN_NO_COMPETENTE: 'Aún no competente', CANCELADO: 'Cancelado',
    };
    return map[status] ?? status;
  }

  /** Mensaje "¿qué sigue?" para el candidato, según la etapa actual. */
  candidateNextStep = computed<string>(() => {
    const cur = this.currentStage();
    if (!cur) {
      if (this.myCertificate()) return '¡Felicidades! Tu certificado ya fue emitido.';
      if (this.stages().some(s => !s.candidate_access)) return 'Tu evaluador te habilitará la siguiente etapa cuando corresponda.';
      return 'Tu proceso está completo.';
    }
    switch (cur.stage_code) {
      case 'DERECHOS_OBLIGACIONES': return 'Lee y acepta tus derechos y obligaciones para comenzar.';
      case 'DIAGNOSTICO':
        if (!this.diagModality()) return 'Tu evaluador está preparando tu examen diagnóstico.';
        if (this.diagModality() === 'en_linea' && !this.diagIsSubmitted()) return 'Contesta tu examen diagnóstico en línea.';
        if (this.diagModality() === 'presencial' && !this.diagPhotoUrl()) return 'Sube la foto de tu examen diagnóstico contestado.';
        return 'Tu evaluador está revisando tu diagnóstico.';
      case 'CARTA_COMPROMISO': return 'Firma tu carta compromiso.';
      case 'PREPARACION_EVALUACION': return 'Tu evaluador está definiendo la fecha, el lugar y la modalidad de tu evaluación.';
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
      case 'TRAMITE_CERTIFICADO': return 'Tu certificado está en trámite.';
      default: return this.info(cur.stage_code).description;
    }
  });

  async select(stage: ProcessStage) {
    this.selected.set(stage.stage_code);
    this.feedback.set('');
    await this.loadPanel(stage.stage_code);
  }

  private async loadPanel(stageCode: string) {
    const id = this.processId();
    switch (stageCode) {
      case 'DERECHOS_OBLIGACIONES':
        this.rights.set(await this.stagesSvc.getRights(id)); break;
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
      case 'CARTA_COMPROMISO':
        this.commitment.set(await this.stagesSvc.getCommitment(id)); break;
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
        break;
      }
      case 'RECOPILACION_EVIDENCIAS':
      case 'INSTRUMENTO_EVALUACION': {
        const [products, evidences] = await Promise.all([this.stagesSvc.getRequiredProducts(id), this.evidencesSvc.list(id)]);
        this.products.set(products);
        this.evidences.set(evidences);
        if (this.canActEvaluador()) await this.loadInstrument();
        break;
      }
      case 'EMISION_JUICIO':
      case 'CEDULA_EVALUACION': {
        const [judgment, preview, readiness, cedula] = await Promise.all([
          this.stagesSvc.getJudgment(id),
          this.canActEvaluador() ? this.stagesSvc.previewCedula(id) : Promise.resolve(null),
          this.canActEvaluador() ? this.stagesSvc.checkReadiness(id) : Promise.resolve(null),
          this.stagesSvc.getCedula(id),
        ]);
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
        const [rp, cedula] = await Promise.all([this.stagesSvc.getResultsPresentation(id), this.stagesSvc.getCedula(id)]);
        this.resultsPresentation.set(rp);
        this.cedula.set(cedula);
        break;
      }
      case 'TRAMITE_CERTIFICADO':
        if (this.isAdmin()) this.certRequests.set(await this.certificatesSvc.listRequests(id));
        break;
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

  async doSaveDiagnostic() {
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

  // ─── 3) Carta compromiso ─────────────────────────────────────────────────
  async doSignCommitment() {
    await this.run(() => this.stagesSvc.signCommitment(this.processId(), true), '✅ Carta compromiso firmada.');
  }

  // ─── 4) Preparación de la evaluación ─────────────────────────────────────
  async doSavePlan(submit: boolean) {
    if (submit && (!this.planStart() || !this.planLocation())) {
      this.feedback.set('Indica al menos la fecha y el lugar de la evaluación.');
      return;
    }
    await this.run(() => this.stagesSvc.savePlan(this.processId(), {
      planned_start: this.planStart() || undefined, planned_end: this.planEnd() || undefined,
      location: this.planLocation() || undefined, modality: this.planModality() || undefined,
      observations: this.planObservations() || undefined, submit,
    }), submit ? '✅ Plan de evaluación acordado. El candidato ya puede entregar sus productos.' : '✅ Borrador guardado.');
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

  /** Evidencias sueltas (sin producto asociado) — p. ej. subidas antes del nuevo flujo. */
  otherEvidences = computed(() => this.evidences().filter(e => !e.guia_id && e.evidence_type !== 'diagnostico'));

  // ─── 5) Recopilación de evidencias: instrumento ──────────────────────────
  private async loadInstrument() {
    let rows = await this.stagesSvc.getInstrument(this.processId());
    // Se prepara solo la primera vez que el evaluador abre la etapa.
    if (!rows.length && !this.selectedStage()?.locked) {
      const init = await this.stagesSvc.initInstrument(this.processId());
      if (init.ok) rows = await this.stagesSvc.getInstrument(this.processId());
    }
    this.instrument.set(rows);
    this.instrumentDirty.set(false);
    this.dirtyGroups.set(new Set());
    const firstPending = this.instrumentGroups().find(g => g.rows.some(r => r.respuesta === null));
    this.activeGroupKey.set((firstPending ?? this.instrumentGroups()[0])?.key ?? null);
  }

  private groupKeyOf(row: ReactivoRow): string {
    return row.reactivos?.guias_observacion?.id ?? 'sin-guia';
  }
  private markDirty(row: ReactivoRow) {
    this.instrumentDirty.set(true);
    this.dirtyGroups.update(s => new Set(s).add(this.groupKeyOf(row)));
  }
  isGroupDirty(group: InstrumentGroup): boolean {
    return this.dirtyGroups().has(group.key);
  }

  setReactivoRespuesta(row: ReactivoRow, value: boolean) {
    this.instrument.update(list => list.map(r => r.id === row.id ? { ...r, respuesta: value } : r));
    this.markDirty(row);
  }
  setReactivoObs(row: ReactivoRow, value: string) {
    this.instrument.update(list => list.map(r => r.id === row.id ? { ...r, observaciones: value } : r));
    this.markDirty(row);
  }
  /** Marca «Cumple» a todos los reactivos sin responder de una sección (atajo para el evaluador). */
  markAllYes(group: InstrumentGroup) {
    const ids = new Set(group.rows.filter(r => r.respuesta === null).map(r => r.id));
    if (!ids.size) return;
    this.instrument.update(list => list.map(r => ids.has(r.id) ? { ...r, respuesta: true } : r));
    this.instrumentDirty.set(true);
    this.dirtyGroups.update(s => new Set(s).add(group.key));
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

  /** Guarda solo los reactivos de una sección del instrumento. */
  async doSaveGroup(group: InstrumentGroup) {
    const ids = new Set(group.rows.map(r => r.id));
    const records = this.instrument().filter(r => ids.has(r.id))
      .map(r => ({ reactivo_id: r.reactivo_id, respuesta: r.respuesta, observaciones: r.observaciones ?? undefined }));
    this.savingGroup.set(group.key);
    const res = await this.stagesSvc.bulkSaveReactivos(this.processId(), records);
    this.savingGroup.set(null);
    if (res.ok) {
      this.dirtyGroups.update(s => { const n = new Set(s); n.delete(group.key); return n; });
      if (!this.dirtyGroups().size) this.instrumentDirty.set(false);
      this.feedback.set(`✅ Avance de «${group.titulo}» guardado.`);
    } else {
      this.feedback.set(res.error ?? 'No se pudo guardar la sección.');
    }
  }

  async doSaveReactivos() {
    const records = this.instrument().map(r => ({ reactivo_id: r.reactivo_id, respuesta: r.respuesta, observaciones: r.observaciones ?? undefined }));
    this.busy.set(true);
    const res = await this.stagesSvc.bulkSaveReactivos(this.processId(), records);
    this.busy.set(false);
    if (res.ok) {
      this.feedback.set('✅ Instrumento guardado.');
      this.instrumentDirty.set(false);
      this.dirtyGroups.set(new Set());
    } else {
      this.feedback.set(res.error ?? 'No se pudo guardar el instrumento.');
    }
  }

  async doCompleteEvidenceStage() {
    if (this.instrumentDirty()) await this.doSaveReactivos();
    await this.run(() => this.stagesSvc.completeEvidenceStage(this.processId()), '✅ Recopilación de evidencias cerrada. Ya puedes emitir el juicio.');
  }

  // ─── 6) Emisión de juicio ────────────────────────────────────────────────
  async doEmitJudgment() {
    await this.run(
      () => this.stagesSvc.emitJudgment(this.processId(), {
        result: this.judgmentResult(),
        observations: this.judgmentObservations() || undefined,
        mejores_practicas: this.mejoresPracticas() || undefined,
        recomendaciones: this.recomendaciones() || undefined,
        incidencias: this.incidencias() || undefined,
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
    await this.run(
      () => this.stagesSvc.respondResults(this.processId(), this.candidateAgrees()!, this.candidateComments() || undefined, this.surveyAnswers()),
      '✅ ¡Gracias! Tu respuesta quedó registrada.',
    );
  }

  // ─── 8) Trámite de certificado ───────────────────────────────────────────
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
      this.feedback.set(approve ? '✅ Certificado emitido.' : 'Trámite rechazado.');
      this.certRequests.set(await this.certificatesSvc.listRequests(this.processId()));
      await this.load();
    } else {
      this.feedback.set(res.error ?? 'No se pudo revisar el trámite.');
    }
  }

  close() { this.closed.emit(); }
}
