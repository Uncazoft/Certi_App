import { Component, computed, inject, output, signal, OnInit } from '@angular/core';
import {
  EVALUATOR_DOCUMENT_TYPES, EvaluatorDocument, EvaluatorDocumentsService,
} from '../../core/services/evaluator-documents.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { DocumentoPanel, DocumentosPanelComponent, TipoDocumento } from '../../shared/documentos-panel/documentos-panel.component';
import { EstadoComponent } from '../../shared/estado/estado.component';

/** "Mis Documentos" del evaluador: su expediente, con el mismo diseño que los documentos del candidato. */
@Component({
  selector: 'app-evaluador-documentos',
  standalone: true,
  imports: [DocumentosPanelComponent, EstadoComponent],
  templateUrl: './evaluador-documentos.component.html',
  styleUrl: './evaluador-documentos.component.css',
})
export class EvaluadorDocumentosComponent implements OnInit {
  private readonly svc = inject(EvaluatorDocumentsService);
  private readonly confirmSvc = inject(ConfirmDialogService);

  /** Se emite cuando cambia el expediente, para que el aviso de Inicio se actualice. */
  changed = output<void>();

  /** Todos los documentos del expediente del evaluador son obligatorios. */
  readonly tipos: TipoDocumento[] = EVALUATOR_DOCUMENT_TYPES.map((t) => ({ ...t, requirement: 'required' }));

  loading = signal(true);
  docs = signal<EvaluatorDocument[]>([]);
  readonly vista = computed(() => this.docs().map((d) => ({ ...d, motivo: d.motivo_rechazo })));
  subiendo = signal(false);
  feedback = signal('');

  async ngOnInit() { await this.load(); }

  async load() {
    this.docs.set(await this.svc.listMine());
    this.loading.set(false);
  }

  async subir({ tipo, archivo }: { tipo: string; archivo: File }) {
    this.subiendo.set(true);
    this.feedback.set('');
    const res = await this.svc.upload(tipo, archivo);
    this.subiendo.set(false);
    if (res.ok) { await this.load(); this.changed.emit(); }
    else this.feedback.set(res.error ?? 'No se pudo subir el documento.');
  }

  async view(d: DocumentoPanel) {
    const url = await this.svc.getUrl(d.id);
    if (url) window.open(url, '_blank', 'noopener');
    else this.feedback.set('No se pudo abrir el documento.');
  }

  async remove(d: DocumentoPanel) {
    const ok = await this.confirmSvc.ask({ title: 'Eliminar documento', message: `¿Eliminar "${d.file_name}"?` });
    if (!ok) return;
    const res = await this.svc.remove(d.id);
    if (res.ok) { await this.load(); this.changed.emit(); }
    else this.feedback.set(res.error ?? 'No se pudo eliminar el documento.');
  }
}
