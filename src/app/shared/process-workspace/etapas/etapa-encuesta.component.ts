import { Component, inject, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { StagesService } from '../../../core/services/stages.service';
import { ProcessStage } from '../../../core/services/certification-process.service';
import { ConfirmDialogService } from '../../confirm-dialog/confirm-dialog.service';
import { WorkspaceContext } from '../workspace-context';
import { EncuestaFormComponent } from './encuesta-form.component';

/**
 * Etapa "Encuesta del proceso de certificación": el candidato la responde al
 * recibir el certificado y con eso cierra el expediente.
 */
@Component({
  selector: 'app-etapa-encuesta',
  standalone: true,
  imports: [DatePipe, EncuestaFormComponent],
  templateUrl: './etapa-encuesta.component.html',
  styleUrl: '../pw-comun.css',
})
export class EtapaEncuestaComponent {
  stage = input.required<ProcessStage>();

  protected readonly ctx = inject(WorkspaceContext);
  private readonly stagesSvc = inject(StagesService);
  private readonly confirmSvc = inject(ConfirmDialogService);

  async doSubmitProcessSurvey() {
    if (!this.ctx.surveyReady()) return;
    const ctx = this.ctx;
    await ctx.run(() => this.stagesSvc.submitSurvey(ctx.processId(), 'ENCUESTA_PROCESO_CERTIFICACION', ctx.surveyAnswers(), ctx.surveyFecha(), ctx.surveyFirma()!),
      '✅ ¡Gracias! Tu proceso de certificación quedó concluido.');
  }

  async doAllowSurveyCorrection() {
    const ok = await this.confirmSvc.ask({
      title: 'Permitir corrección',
      message: '¿Permitir que el candidato corrija esta encuesta?',
      detail: 'El candidato podrá cambiar la fecha y sus respuestas una vez, y deberá volver a firmar. La versión anterior queda guardada.',
      unPaso: true, confirmText: 'Sí, permitir',
    });
    if (!ok) return;
    await this.ctx.run(() => this.stagesSvc.allowSurveyCorrection(this.ctx.processId()), '✅ El candidato ya puede corregir su encuesta.');
  }

  async doCorrectSurvey() {
    if (!this.ctx.surveyReady()) return;
    const ctx = this.ctx;
    await ctx.run(() => this.stagesSvc.correctSurvey(ctx.processId(), ctx.surveyAnswers(), ctx.surveyFecha(), ctx.surveyFirma()!),
      '✅ Tu corrección quedó guardada.');
  }

  async doCloseProcess() {
    const ok = await this.confirmSvc.ask({
      title: 'Cerrar expediente',
      message: '¿Cerrar el expediente sin la encuesta del candidato?',
      detail: 'El candidato ya no podrá responderla.',
      confirmText: 'Sí, cerrar expediente',
    });
    if (!ok) return;
    await this.ctx.run(() => this.stagesSvc.closeProcess(this.ctx.processId()), '✅ Expediente cerrado.');
  }
}
