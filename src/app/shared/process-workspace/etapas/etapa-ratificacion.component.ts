import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { StagesService } from '../../../core/services/stages.service';
import { ConfirmDialogService } from '../../confirm-dialog/confirm-dialog.service';
import { WorkspaceContext } from '../workspace-context';

/** Etapa "Ratificación del juicio": la administración ratifica o repone el proceso. */
@Component({
  selector: 'app-etapa-ratificacion',
  standalone: true,
  imports: [DatePipe, FormsModule],
  templateUrl: './etapa-ratificacion.component.html',
  styleUrl: '../pw-comun.css',
})
export class EtapaRatificacionComponent {
  protected readonly ctx = inject(WorkspaceContext);
  private readonly stagesSvc = inject(StagesService);
  private readonly confirmSvc = inject(ConfirmDialogService);

  /** QA-0144: el motivo del candidato va tras la marca en observations (ver etapa de resultados). */
  motivoInconformidad = computed(() => {
    const t = String(this.ctx.resultsPresentation()?.['observations'] ?? '');
    const i = t.indexOf('Comentarios del candidato:');
    return i < 0 ? '' : t.slice(i + 'Comentarios del candidato:'.length).trim();
  });
  dictamenNotas = signal('');
  reposicionEvaluatorId = signal('');

  async doDecideDictamen(decision: 'ratificado' | 'no_ratificado') {
    if (decision === 'no_ratificado' && !this.dictamenNotas().trim()) {
      this.ctx.feedback.set('Indica por qué no se ratifica el juicio.');
      return;
    }
    const ok = await this.confirmSvc.ask({
      title: decision === 'ratificado' ? 'Ratificar juicio' : 'No ratificar juicio',
      message: decision === 'ratificado' ? '¿Ratificar el juicio del evaluador?' : '¿Confirmas que el evaluador no se apegó a la normatividad?',
      detail: decision === 'ratificado'
        ? 'Si el juicio es Competente, podrá iniciarse el trámite del certificado.'
        : 'El proceso se repondrá al candidato, sin costo y con un evaluador distinto.',
      // QA-0046/0084: ratificar es una acción positiva; antes caía en el rojo "Sí, eliminar".
      unPaso: decision === 'ratificado',
      confirmText: decision === 'ratificado' ? 'Sí, ratificar' : 'Sí, no ratificar',
    });
    if (!ok) return;
    await this.ctx.run(() => this.stagesSvc.decideDictamen(this.ctx.processId(), decision, this.dictamenNotas() || undefined), '✅ Dictamen registrado.');
  }

  async doReponerProceso() {
    if (!this.reposicionEvaluatorId()) { this.ctx.feedback.set('Elige al nuevo evaluador.'); return; }
    const ok = await this.confirmSvc.ask({
      title: 'Reponer proceso',
      message: '¿Reponer la evaluación con el evaluador elegido?',
      detail: 'Se reinician plan, instrumento, cédula, juicio y resultados. La evaluación anterior queda guardada en el dictamen; el diagnóstico y la carta se conservan.',
      confirmText: 'Sí, reponer',
    });
    if (!ok) return;
    await this.ctx.run(() => this.stagesSvc.reponerProceso(this.ctx.processId(), this.reposicionEvaluatorId()), '✅ Proceso repuesto con el nuevo evaluador.');
  }
}
