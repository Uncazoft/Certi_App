import { Component, WritableSignal, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { StagesService } from '../../../core/services/stages.service';
import { SignaturePadComponent } from '../../signature-pad/signature-pad.component';
import { WorkspaceContext } from '../workspace-context';
import { borradorDeSenales } from '../../../core/services/borradores.service';
import { AvisoBorradorComponent } from '../../aviso-borrador/aviso-borrador.component';
import { ConfirmDialogService } from '../../confirm-dialog/confirm-dialog.service';

/**
 * Etapa 6 "Emisión de juicio": pre-calificación, corrección de reactivos con
 * motivo y juicio definitivo con la cédula firmada.
 */
@Component({
  selector: 'app-etapa-juicio',
  standalone: true,
  imports: [DatePipe, FormsModule, SignaturePadComponent, AvisoBorradorComponent],
  templateUrl: './etapa-juicio.component.html',
  styleUrls: ['../pw-comun.css', './etapa-juicio.component.css'],
})
export class EtapaJuicioComponent {
  protected readonly ctx = inject(WorkspaceContext);
  private readonly stagesSvc = inject(StagesService);
  private readonly confirmSvc = inject(ConfirmDialogService);

  judgmentResult = signal<'competente' | 'aun_no_competente'>('competente');
  judgmentObservations = signal('');
  mejoresPracticas = signal('');
  recomendaciones = signal('');
  incidencias = signal('No se presentó ninguna.');
  judgmentSignature = signal<string | null>(null);
  /** Lo escrito en el juicio se guarda en el dispositivo hasta emitirlo (sin la firma). */
  readonly borrador = borradorDeSenales({
    judgmentObservations: this.judgmentObservations, mejoresPracticas: this.mejoresPracticas,
    recomendaciones: this.recomendaciones, incidencias: this.incidencias,
  } as Record<string, WritableSignal<unknown>>);

  corrOpen = signal(false);
  corrReactivo = signal<string | null>(null);
  corrRespuesta = signal(true);
  corrObservaciones = signal('');
  corrMotivo = signal('');

  constructor() {
    // Cada recarga trae la vista previa de la cédula: el juicio toma el que sugiere el instrumento.
    effect(() => {
      const sugerido = this.ctx.cedulaPreview()?.juicio_sugerido;
      if (sugerido) untracked(() => this.judgmentResult.set(sugerido));
    });
    effect(() => {
      const pid = this.ctx.processId();
      if (pid && this.ctx.canActEvaluador()) untracked(() => void this.borrador.iniciar(`juicio:${pid}`));
    });
    // Y una pre-calificación recién cargada cierra la corrección que estuviera abierta.
    effect(() => {
      this.ctx.precal();
      untracked(() => this.corrReactivo.set(null));
    });
  }

  async doEmitPrecalificacion() {
    await this.ctx.run(() => this.stagesSvc.emitPrecalificacion(this.ctx.processId()), '✅ Pre-calificación emitida. El candidato no la ve.');
  }

  startCorreccion(r: { reactivo_id: string; respuesta: boolean | null; observaciones: string | null }) {
    this.corrReactivo.set(r.reactivo_id);
    this.corrRespuesta.set(!r.respuesta);
    this.corrObservaciones.set(r.observaciones ?? '');
    this.corrMotivo.set('');
  }

  async doCorregirReactivo() {
    const reactivo_id = this.corrReactivo();
    if (!reactivo_id) return;
    if (this.corrMotivo().trim().length < 5) { this.ctx.feedback.set('Indica el motivo de la corrección.'); return; }
    await this.ctx.run(() => this.stagesSvc.corregirReactivo(this.ctx.processId(), {
      reactivo_id, respuesta: this.corrRespuesta(), observaciones: this.corrObservaciones(), motivo: this.corrMotivo().trim(),
    }), '✅ Corrección registrada.');
  }

  async doEmitJudgment() {
    if (!this.judgmentSignature()) { this.ctx.feedback.set('Firma la cédula antes de emitir el juicio.'); return; }
    // QA-0040: el juicio definitivo no se puede corregir después.
    const competente = this.judgmentResult() === 'competente';
    const seguro = await this.confirmSvc.ask({
      title: 'Emitir juicio definitivo',
      message: `¿Emitir el juicio ${competente ? 'COMPETENTE' : 'TODAVÍA NO COMPETENTE'}?`,
      detail: 'Se genera la cédula con tu firma. Después ya no podrás corregir reactivos ni cambiar el juicio.',
      confirmText: 'Sí, emitir juicio',
    });
    if (!seguro) return;
    const clave = this.borrador.clave;
    const ok = await this.ctx.run(
      () => this.stagesSvc.emitJudgment(this.ctx.processId(), {
        result: this.judgmentResult(),
        observations: this.judgmentObservations() || undefined,
        mejores_practicas: this.mejoresPracticas() || undefined,
        recomendaciones: this.recomendaciones() || undefined,
        incidencias: this.incidencias() || undefined,
        evaluator_signature: this.judgmentSignature() ?? undefined,
      }),
      '✅ Cédula generada y juicio emitido.',
    );
    if (ok) await this.borrador.enviado(clave);
  }
}
