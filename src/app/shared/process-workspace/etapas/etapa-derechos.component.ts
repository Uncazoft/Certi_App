import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { StagesService } from '../../../core/services/stages.service';
import { WorkspaceContext } from '../workspace-context';
import { FirmaPapelComponent } from './firma-papel.component';

/** Etapa 1 "Derechos y obligaciones": el candidato los lee y los acepta. */
@Component({
  selector: 'app-etapa-derechos',
  standalone: true,
  imports: [DatePipe, FirmaPapelComponent],
  templateUrl: './etapa-derechos.component.html',
  styleUrls: ['../pw-comun.css', './etapa-derechos.component.css'],
})
export class EtapaDerechosComponent {
  protected readonly ctx = inject(WorkspaceContext);
  private readonly stagesSvc = inject(StagesService);

  rightsChecked = signal(false);

  async doAcceptRights() {
    if (!this.rightsChecked()) { this.ctx.feedback.set('Marca la casilla para manifestar tu aceptación.'); return; }
    await this.ctx.run(() => this.stagesSvc.acceptRights(this.ctx.processId(), true), '✅ Derechos y obligaciones aceptados.');
  }
}
