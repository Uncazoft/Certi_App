import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { StagesService } from '../../../core/services/stages.service';
import { WorkspaceContext } from '../workspace-context';
import { EncuestaFormComponent } from './encuesta-form.component';
import { SignaturePadComponent } from '../../signature-pad/signature-pad.component';

/**
 * Etapa 7 "Presentación de resultados": el evaluador presenta la cédula; el
 * candidato manifiesta su conformidad y responde la encuesta de satisfacción.
 */
const MARCA_CANDIDATO = 'Comentarios del candidato:';

@Component({
  selector: 'app-etapa-resultados',
  standalone: true,
  imports: [FormsModule, EncuestaFormComponent, SignaturePadComponent],
  templateUrl: './etapa-resultados.component.html',
  styleUrl: '../pw-comun.css',
})
export class EtapaResultadosComponent {
  protected readonly ctx = inject(WorkspaceContext);
  private readonly stagesSvc = inject(StagesService);

  presentObservations = signal('');
  /** QA-0044/0082: observations guarda el mensaje del evaluador y, tras la marca, el comentario del candidato. */
  private readonly partes = computed(() => {
    const t = String(this.ctx.resultsPresentation()?.['observations'] ?? '');
    const i = t.indexOf(MARCA_CANDIDATO);
    return i < 0 ? { evaluador: t.trim(), candidato: '' } : { evaluador: t.slice(0, i).trim(), candidato: t.slice(i + MARCA_CANDIDATO.length).trim() };
  });
  mensajeEvaluador = computed(() => this.partes().evaluador);
  comentarioCandidato = computed(() => this.partes().candidato);
  candidateAgrees = signal<boolean | null>(null);
  candidateComments = signal('');
  /** Cada documento con su propia firma, dibujada aquí. */
  firmaInstrumento = signal<string | null>(null);
  firmaCedula = signal<string | null>(null);

  async doPresentResults() {
    await this.ctx.run(() => this.stagesSvc.presentResults(this.ctx.processId(), this.presentObservations() || undefined),
      '✅ Resultados presentados. El candidato ya puede ver su cédula.');
  }

  async doRespondResults() {
    if (this.candidateAgrees() === null) { this.ctx.feedback.set('Indica si estás de acuerdo con el juicio de evaluación.'); return; }
    if (this.candidateAgrees() === false && this.candidateComments().trim().length < 10) {
      this.ctx.feedback.set('Explica en qué no estás de acuerdo con el juicio (al menos 10 caracteres).'); return;
    }
    if (!this.firmaInstrumento()) { this.ctx.feedback.set('Firma el Instrumento de Evaluación en su recuadro.'); return; }
    if (!this.firmaCedula()) { this.ctx.feedback.set('Firma la Cédula de Evaluación en su recuadro.'); return; }
    if (!this.ctx.surveyReady()) return;
    const ctx = this.ctx;
    await ctx.run(
      () => this.stagesSvc.respondResults(ctx.processId(), this.candidateAgrees()!, this.candidateComments() || undefined, ctx.surveyAnswers(), ctx.surveyFecha(), ctx.surveyFirma()!,
        this.firmaInstrumento()!, this.firmaCedula()!),
      '✅ ¡Gracias! Tu respuesta quedó registrada.',
    );
  }
}
