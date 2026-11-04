import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';
import { StagesService, DictamenPendiente } from '../../core/services/stages.service';
import { EstadoComponent } from '../../shared/estado/estado.component';

/**
 * Bandeja de los administradores: expedientes con resultados ya presentados que
 * esperan ratificación del juicio. La revisión y la decisión se hacen dentro
 * del expediente (etapa "Ratificación del juicio").
 */
import { PanelLayoutService } from '../../core/services/panel-layout.service';
@Component({
  selector: 'app-dictamen-bandeja',
  standalone: true,
  imports: [EstadoComponent, CommonModule, ProcessWorkspaceComponent],
  templateUrl: './dictamen-bandeja.component.html',
  styleUrl: './dictamen-bandeja.component.css',
})
export class DictamenBandejaComponent implements OnInit {
  /** Expediente abierto en la URL (?exp=) para restaurarlo al recargar. */
  private readonly panel = inject(PanelLayoutService);
  private readonly stagesSvc = inject(StagesService);

  loading = signal(true);
  loadError = signal('');
  pendientes = signal<DictamenPendiente[]>([]);
  selectedId = signal<string | null>(null);

  async ngOnInit() {
    const exp = this.panel.expedienteEnUrl();
    if (exp) { this.selectedId.set(exp); }
    await this.load();
  }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      this.pendientes.set(await this.stagesSvc.listDictamenPendientes());
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    }
    this.loading.set(false);
  }

  open(id: string) { this.selectedId.set(id); }
  onClosed() { this.selectedId.set(null); this.load(); }
}
