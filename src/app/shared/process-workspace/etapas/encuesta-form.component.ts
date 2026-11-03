import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SignaturePadComponent } from '../../signature-pad/signature-pad.component';
import { WorkspaceContext } from '../workspace-context';

/** Escala de 4 opciones del formato de encuesta. */
const SURVEY_SCALE = [
  { value: '1', label: 'Totalmente en desacuerdo' },
  { value: '2', label: 'Parcialmente en desacuerdo' },
  { value: '3', label: 'De acuerdo' },
  { value: '4', label: 'Muy de acuerdo' },
];

/**
 * Preguntas de la encuesta activa, fecha y firma. Las respuestas viven en el
 * expediente (las prepara al cargar la etapa), así que Resultados y la Encuesta
 * del proceso validan y envían lo mismo.
 */
@Component({
  selector: 'app-encuesta-form',
  standalone: true,
  imports: [FormsModule, SignaturePadComponent],
  template: `
    <div class="pw-survey">
      @for (q of ctx.survey()?.questions ?? []; track q.key; let i = $index) {
      <fieldset class="pw-survey-q">
        <legend>{{ i + 1 }}. {{ q.label }}</legend>
        <div class="pw-survey-scale">
          @for (o of surveyScale; track o.value) {
          <label [class.on]="ctx.surveyAnswers()[q.key] === o.value">
            <input type="radio" [name]="'survey-' + q.key" [checked]="ctx.surveyAnswers()[q.key] === o.value" (change)="setAnswer(q.key, o.value)">
            {{ o.label }}
          </label>
          }
        </div>
      </fieldset>
      } @empty {
      <p class="pw-muted">No se pudo cargar la encuesta.</p>
      }
      <label class="pw-field">Fecha <input type="date" [ngModel]="ctx.surveyFecha()" (ngModelChange)="ctx.surveyFecha.set($event)"></label>
      <app-signature-pad label="Firma del candidato" (changed)="ctx.surveyFirma.set($event)"></app-signature-pad>
    </div>
  `,
  styleUrls: ['../pw-comun.css', './encuesta-form.component.css'],
})
export class EncuestaFormComponent {
  protected readonly ctx = inject(WorkspaceContext);
  readonly surveyScale = SURVEY_SCALE;

  setAnswer(key: string, value: string) {
    this.ctx.surveyAnswers.update(a => ({ ...a, [key]: value }));
  }
}
