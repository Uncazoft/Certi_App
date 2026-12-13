import { Component, computed, inject, signal, OnInit } from '@angular/core';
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
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';
@Component({
  selector: 'app-dictamen-bandeja',
  standalone: true,
  imports: [PaginadorComponent, EstadoComponent, CommonModule, ProcessWorkspaceComponent],
  templateUrl: './dictamen-bandeja.component.html',
  styleUrl: './dictamen-bandeja.component.css',
})
export class DictamenBandejaComponent implements OnInit {
  readonly pag = paginar(() => this.filtrados());
  /** Expediente abierto en la URL (?exp=) para restaurarlo al recargar. */
  private readonly panel = inject(PanelLayoutService);
  private readonly stagesSvc = inject(StagesService);

  loading = signal(true);
  loadError = signal('');
  pendientes = signal<DictamenPendiente[]>([]);

  busqueda = signal('');
  /** Lo que coincide con el buscador (folio, candidato, estándar o evaluador). */
  filtrados = computed(() => {
    const q = this.busqueda().trim().toLowerCase();
    if (!q) return this.pendientes();
    return this.pendientes().filter((p) => [p.folio, p.participants?.full_name, p.participants?.email, p.estandares?.codigo, p.estandares?.nombre, p.users?.full_name].some((t) => t?.toLowerCase().includes(q)));
  });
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
