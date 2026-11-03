import { Component, inject, input } from '@angular/core';
import { StagesService, DocumentoFirmado } from '../../../core/services/stages.service';
import { EvidencesService } from '../../../core/services/evidences.service';
import { WorkspaceContext } from '../workspace-context';

/** Formato firmado en papel: el evaluador sube el escaneo y queda registrado como firma. */
@Component({
  selector: 'app-firma-papel',
  standalone: true,
  template: `
    <div class="pw-paper">
      <p class="pw-muted small">¿Se firmó en papel? Sube el escaneo para registrarlo.</p>
      <div class="pw-upload">
        <input type="file" accept="application/pdf,image/*" aria-label="Escaneo del documento firmado" (change)="onFile($event)">
        <button type="button" class="pw-btn xs ui-btn ui-btn--secondary ui-btn--sm" [disabled]="ctx.busy()" (click)="registrar()">Registrar firma en papel</button>
      </div>
    </div>
  `,
  styleUrls: ['../pw-comun.css', './firma-papel.component.css'],
})
export class FirmaPapelComponent {
  documento = input.required<DocumentoFirmado>();

  protected readonly ctx = inject(WorkspaceContext);
  private readonly stagesSvc = inject(StagesService);
  private readonly evidencesSvc = inject(EvidencesService);
  private archivo: File | null = null;

  onFile(e: Event) {
    this.archivo = (e.target as HTMLInputElement).files?.[0] ?? null;
  }

  async registrar() {
    if (!this.archivo) { this.ctx.feedback.set('Selecciona el escaneo del documento firmado.'); return; }
    const file = this.archivo;
    const documento = this.documento();
    const processId = this.ctx.processId();
    await this.ctx.run(async () => {
      const subida = await this.evidencesSvc.upload(processId, file, 'documento_firmado', `Firmado en papel: ${documento}`);
      if (!subida.ok || !subida.id) return subida;
      return this.stagesSvc.registerPaperSignature(processId, documento, subida.id);
    }, '✅ Firma en papel registrada.');
    this.archivo = null;
  }
}
