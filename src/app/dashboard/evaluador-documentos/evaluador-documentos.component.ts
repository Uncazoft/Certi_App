import { Component, computed, inject, output, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  EVALUATOR_DOC_STATUS_LABEL, EVALUATOR_DOCUMENT_TYPES, EvaluatorDocument, EvaluatorDocumentsService, evaluatorDocsPendientes,
} from '../../core/services/evaluator-documents.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';

/** "Mis Documentos" del evaluador: su expediente, con el estado y el motivo de rechazo de cada documento. */
import { acceptDe, ayudaDe, validarArchivo } from '../../core/utils/politica-archivos';
@Component({
  selector: 'app-evaluador-documentos',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './evaluador-documentos.component.html',
  styleUrl: './evaluador-documentos.component.css',
})
export class EvaluadorDocumentosComponent implements OnInit {
  protected readonly acceptDe = acceptDe;
  protected readonly ayudaDe = ayudaDe;
  private readonly svc = inject(EvaluatorDocumentsService);
  private readonly confirmSvc = inject(ConfirmDialogService);

  /** Se emite cuando cambia el expediente, para que el aviso de Inicio se actualice. */
  changed = output<void>();

  readonly types = EVALUATOR_DOCUMENT_TYPES;
  readonly statusLabel = EVALUATOR_DOC_STATUS_LABEL;

  loading = signal(true);
  docs = signal<EvaluatorDocument[]>([]);
  busyType = signal<string | null>(null);
  feedback = signal('');
  pendientes = computed(() => evaluatorDocsPendientes(this.docs()));

  async ngOnInit() { await this.load(); }

  async load() {
    this.docs.set(await this.svc.listMine());
    this.loading.set(false);
  }

  docsOf(type: string): EvaluatorDocument[] {
    return this.docs().filter(d => d.type === type);
  }

  async onFile(type: string, event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const motivo = validarArchivo(file, 'documento');
    if (motivo) { this.feedback.set(motivo); return; }
    this.busyType.set(type);
    this.feedback.set('');
    const res = await this.svc.upload(type, file);
    this.busyType.set(null);
    if (res.ok) { await this.load(); this.changed.emit(); }
    else this.feedback.set(res.error ?? 'No se pudo subir el documento.');
  }

  async view(d: EvaluatorDocument) {
    const url = await this.svc.getUrl(d.id);
    if (url) window.open(url, '_blank', 'noopener');
    else this.feedback.set('No se pudo abrir el documento.');
  }

  async remove(d: EvaluatorDocument) {
    const ok = await this.confirmSvc.ask({ title: 'Eliminar documento', message: `¿Eliminar "${d.file_name}"?` });
    if (!ok) return;
    const res = await this.svc.remove(d.id);
    if (res.ok) { await this.load(); this.changed.emit(); }
    else this.feedback.set(res.error ?? 'No se pudo eliminar el documento.');
  }
}
