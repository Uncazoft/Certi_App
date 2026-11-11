import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { CertificationProcessService } from '../../../core/services/certification-process.service';
import { ProcessWorkspaceComponent } from '../../../shared/process-workspace/process-workspace.component';
import { EstadoComponent } from '../../../shared/estado/estado.component';

/**
 * Vista del grupo para el evaluador: el mismo expediente, pero para todo el
 * grupo (modo 'grupo'). Lo que se configura ahí aplica a todos; debajo de
 * cada etapa se ve el avance de cada candidato y "Calificar →" abre su
 * expediente en esa etapa. Al cerrarlo se vuelve a la vista del grupo.
 */
@Component({
  selector: 'app-grupo-vista',
  standalone: true,
  imports: [ProcessWorkspaceComponent, EstadoComponent],
  template: `
    @if (candidato(); as c) {
      <app-process-workspace [processId]="c.processId" [etapaInicial]="c.etapa" (closed)="volverAlGrupo()" />
    } @else if (referencia(); as ref) {
      <app-process-workspace [processId]="ref" modo="grupo" [etapaInicial]="etapaGrupo()"
        (abrirCandidato)="abrirCandidato($event)" (closed)="cerrar.emit()" />
    } @else if (loading()) {
      <app-estado tipo="cargando" titulo="Cargando el grupo…" />
    } @else {
      <div class="gv-vacio">
        <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" (click)="cerrar.emit()">← Mis grupos</button>
        <app-estado tipo="error" [titulo]="error() || 'Este grupo todavía no tiene candidatos.'" [mensaje]="''" (reintentar)="load()" />
      </div>
    }
  `,
  styles: [`.gv-vacio { max-width: 720px; margin: 0 auto; display: flex; flex-direction: column; gap: 1rem; align-items: flex-start; }`],
})
export class GrupoVistaComponent implements OnInit {
  groupId = input.required<string>();
  cerrar = output<void>();

  private readonly processSvc = inject(CertificationProcessService);

  loading = signal(true);
  error = signal('');
  /** Expediente de un integrante que sirve de puerta al grupo (lo común se guarda en el grupo). */
  referencia = signal<string | null>(null);
  /** Candidato abierto desde la vista del grupo, en la etapa que se estaba viendo. */
  candidato = signal<{ processId: string; etapa: string } | null>(null);
  /** Etapa a la que se regresa al volver al grupo. */
  etapaGrupo = signal<string | null>(null);

  async ngOnInit() { await this.load(); }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      const d = await this.processSvc.avanceGrupo(this.groupId());
      this.referencia.set(d.candidatos[0]?.process_id ?? null);
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo cargar el grupo.');
    }
    this.loading.set(false);
  }

  abrirCandidato(ev: { processId: string; etapa: string }) {
    this.etapaGrupo.set(ev.etapa);
    this.candidato.set(ev);
  }

  volverAlGrupo() { this.candidato.set(null); }
}
