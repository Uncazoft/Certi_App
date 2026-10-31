import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';
import { StagesService, DictamenPendiente } from '../../core/services/stages.service';

/**
 * Bandeja del Grupo de Dictamen: expedientes con resultados ya presentados que
 * esperan ratificación del juicio. La revisión y la decisión se hacen dentro
 * del expediente (etapa "Ratificación del Grupo de Dictamen").
 */
@Component({
  selector: 'app-dictamen-bandeja',
  standalone: true,
  imports: [CommonModule, ProcessWorkspaceComponent],
  templateUrl: './dictamen-bandeja.component.html',
  styleUrl: './dictamen-bandeja.component.css',
})
export class DictamenBandejaComponent implements OnInit {
  private readonly stagesSvc = inject(StagesService);

  loading = signal(true);
  pendientes = signal<DictamenPendiente[]>([]);
  selectedId = signal<string | null>(null);

  async ngOnInit() { await this.load(); }

  async load() {
    this.loading.set(true);
    this.pendientes.set(await this.stagesSvc.listDictamenPendientes());
    this.loading.set(false);
  }

  open(id: string) { this.selectedId.set(id); }
  onClosed() { this.selectedId.set(null); this.load(); }
}
