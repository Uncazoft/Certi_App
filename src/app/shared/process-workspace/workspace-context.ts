import { Signal, WritableSignal } from '@angular/core';
import { CertificationProcessDetail } from '../../core/services/certification-process.service';
import { Dictamen, DerechosEstado, PdfFormato } from '../../core/services/stages.service';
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

  abstract readonly rights: Signal<DerechosEstado | null>;
  abstract readonly diagnostic: Signal<Record<string, unknown> | null>;
  /** Fecha del diagnóstico, que también lleva la carta. */
  abstract readonly diagFecha: Signal<string | null>;
  abstract readonly commitment: Signal<Record<string, unknown> | null>;
  abstract readonly dictamen: Signal<Dictamen | null>;
  abstract readonly resultsPresentation: Signal<Record<string, unknown> | null>;
  abstract readonly reposicionEvaluadores: Signal<QualifiedEvaluator[]>;
  abstract readonly certRequests: WritableSignal<CertificateRequest[]>;
  abstract readonly tramite: Signal<CertificateRequest | null>;

  /** Ejecuta la acción, muestra el aviso y recarga el expediente si salió bien. */
  abstract run(action: () => Promise<{ ok: boolean; error?: string }>, successMsg: string): Promise<void>;
  abstract load(): Promise<void>;
  abstract doViewFormato(formato: PdfFormato): Promise<void>;
  abstract doViewDiagnosticoPdf(): Promise<void>;
}
