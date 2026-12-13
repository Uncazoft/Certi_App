import { Component, OnInit, computed, inject, output, signal } from '@angular/core';
import { CandidateDocument, DOCUMENT_TYPES, DocumentsService } from '../../core/services/documents.service';
import { DocumentosPanelComponent } from '../../shared/documentos-panel/documentos-panel.component';

/** "Mis documentos" de quien se certifica (candidato, o evaluador en su sección "Mi certificación"). */
@Component({
  selector: 'app-mis-documentos',
  standalone: true,
  imports: [DocumentosPanelComponent],
  template: `
@if (mensaje(); as m) { <p class="md-msg" [class.md-msg--error]="m.error" [attr.role]="m.error ? 'alert' : 'status'">{{ m.texto }}</p> }
<app-documentos-panel [tipos]="tipos" [docs]="vista()" [subiendo]="subiendo()" [error]="error()"
  intro="Sube tus documentos para que el equipo los valide. La fotografía debe ser clara y con fondo blanco; puedes tomarla con tu celular o elegirla de tu galería."
  (subir)="subir($event)" (reintentar)="cargar()" />`,
  styles: [`
    .md-msg { margin: 0 0 1rem; padding: .65rem 1rem; border-radius: var(--radius-md); background: var(--teal-50); color: var(--teal-800); font-size: var(--fs-body-sm); font-weight: 600; }
    .md-msg--error { background: var(--red-50); color: var(--red-700); }
  `],
})
export class MisDocumentosComponent implements OnInit {
  private readonly svc = inject(DocumentsService);
  readonly tipos = DOCUMENT_TYPES;

  /** La lista recién cargada (el panel la usa para su resumen). */
  cargados = output<CandidateDocument[]>();

  readonly docs = signal<CandidateDocument[]>([]);
  readonly vista = computed(() => this.docs().map((d) => ({ ...d, motivo: d.observaciones })));
  readonly error = signal<string | null>(null);
  readonly subiendo = signal(false);
  readonly mensaje = signal<{ texto: string; error: boolean } | null>(null);

  ngOnInit() { void this.cargar(); }

  async cargar() {
    try {
      const lista = await this.svc.list();
      this.docs.set(lista);
      this.error.set(null);
      this.cargados.emit(lista);
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo cargar tu lista de documentos.');
    }
  }

  async subir({ tipo, archivo }: { tipo: string; archivo: File }) {
    this.subiendo.set(true);
    this.mensaje.set(null);
    try {
      await this.svc.uploadSelf(tipo, archivo);
      this.mensaje.set({ texto: 'Documento subido correctamente.', error: false });
      await this.cargar();
    } catch (e: unknown) {
      this.mensaje.set({ texto: e instanceof Error ? e.message : 'No se pudo subir el documento.', error: true });
    } finally {
      this.subiendo.set(false);
    }
  }
}
