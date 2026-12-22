import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { StagesService } from '../../../core/services/stages.service';
import { SignaturePadComponent } from '../../signature-pad/signature-pad.component';
import { WorkspaceContext } from '../workspace-context';
import { FirmaPapelComponent } from './firma-papel.component';

/** Etapa 3 "Carta de solicitud de interés": el candidato la firma tras el diagnóstico. */
@Component({
  selector: 'app-etapa-carta',
  standalone: true,
  imports: [DatePipe, SignaturePadComponent, FirmaPapelComponent],
  templateUrl: './etapa-carta.component.html',
  styleUrl: '../pw-comun.css',
})
export class EtapaCartaComponent {
  protected readonly ctx = inject(WorkspaceContext);
  private readonly stagesSvc = inject(StagesService);

  cartaSignature = signal<string | null>(null);
  cartaDiagSignature = signal<string | null>(null);

  async doFirmarCartaDiagnostico() {
    const firma = this.cartaDiagSignature();
    if (!firma) { this.ctx.feedback.set('Dibuja tu firma de la carta de diagnóstico.'); return; }
    await this.ctx.run(() => this.stagesSvc.firmarDocumento(this.ctx.processId(), 'carta_diagnostico', firma), '✅ Carta de diagnóstico firmada.');
  }

  async doSignCommitment() {
    if (!this.cartaSignature()) { this.ctx.feedback.set('Dibuja tu firma sin salir del recuadro.'); return; }
    await this.ctx.run(() => this.stagesSvc.signCommitment(this.ctx.processId(), true, this.cartaSignature() ?? undefined), '✅ Carta de solicitud de interés firmada.');
  }
}
