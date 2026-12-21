import { Signal, WritableSignal } from '@angular/core';
import { CertificationProcessDetail } from '../../core/services/certification-process.service';
import {
  CedulaCalculada, Dictamen, DerechosEstado, DocumentoFirmaPropia, PdfFormato, Precalificacion, Readiness, SurveyDefinition, SurveyResponse,
} from '../../core/services/stages.service';
import { CertificateRequest } from '../../core/services/certificates.service';
import { QualifiedEvaluator } from '../../core/services/certifications.service';

/**
 * Lo que el expediente comparte con los componentes de cada etapa
 * (`etapas/`). El expediente carga los datos y los refresca después de cada
 * acción; la etapa solo pinta, guarda sus campos y llama a `run()`.
 */
export abstract class WorkspaceContext {
  abstract readonly processId: Signal<string>;
  abstract readonly process: Signal<CertificationProcessDetail | null>;
  abstract readonly busy: WritableSignal<boolean>;
  abstract readonly feedback: WritableSignal<string>;
  abstract readonly isAdmin: Signal<boolean>;
  abstract readonly isCandidato: Signal<boolean>;
  /** Administrador o evaluador asignado: puede actuar por el evaluador. */
  abstract readonly canActEvaluador: Signal<boolean>;
  /** Es el evaluador asignado a este expediente (no basta con ser administrador). */
  abstract readonly isAssignedEvaluador: Signal<boolean>;
  /** La etapa ya está completa (requisito previo de otras acciones). */
  abstract etapaCompleta(code: string): boolean;
  /** Abre la etapa con ese código. */
  abstract irAEtapa(code: string): void;

  /** Documentos que el candidato todavía no firma con su propio trazo. */
  abstract readonly firmasPendientes: Signal<DocumentoFirmaPropia[]>;

  abstract readonly rights: Signal<DerechosEstado | null>;
  abstract readonly diagnostic: Signal<Record<string, unknown> | null>;
  /** Fecha del diagnóstico, que también lleva la carta. */
  abstract readonly diagFecha: Signal<string | null>;
  abstract readonly commitment: Signal<Record<string, unknown> | null>;
  abstract readonly cedula: Signal<{ total_score: number; observations: string | null; data: CedulaCalculada } | null>;
  /** Juicio emitido, vista previa de la cédula, pendientes para COMPETENTE y pre-calificación. */
  abstract readonly judgment: Signal<Record<string, unknown> | null>;
  abstract readonly cedulaPreview: Signal<CedulaCalculada | null>;
  abstract readonly readiness: Signal<Readiness | null>;
  abstract readonly precal: Signal<Precalificacion | null>;
  abstract readonly dictamen: Signal<Dictamen | null>;
  abstract readonly resultsPresentation: Signal<Record<string, unknown> | null>;
  abstract readonly reposicionEvaluadores: Signal<QualifiedEvaluator[]>;
  abstract readonly certRequests: WritableSignal<CertificateRequest[]>;
  abstract readonly tramite: Signal<CertificateRequest | null>;

  /** Encuesta activa de la etapa y lo que lleva respondido el candidato. */
  abstract readonly survey: Signal<SurveyDefinition | null>;
  abstract readonly surveyAnswers: WritableSignal<Record<string, string>>;
  abstract readonly surveyFecha: WritableSignal<string>;
  abstract readonly surveyFirma: WritableSignal<string | null>;
  abstract readonly processSurveyResponse: Signal<SurveyResponse | null>;
  /** La encuesta de satisfacción ya se respondió: habilita su PDF. */
  abstract readonly evaluacionSurveyRespondida: Signal<boolean>;

  /** Ejecuta la acción, muestra el aviso y recarga el expediente si salió bien. */
  abstract run(action: () => Promise<{ ok: boolean; error?: string }>, successMsg: string): Promise<boolean>;
  abstract load(): Promise<void>;
  /** Valida respuestas, fecha y firma de la encuesta; si falta algo, lo avisa. */
  abstract surveyReady(): boolean;
  abstract doViewFormato(formato: PdfFormato): Promise<void>;
  abstract doViewDiagnosticoPdf(): Promise<void>;
}
