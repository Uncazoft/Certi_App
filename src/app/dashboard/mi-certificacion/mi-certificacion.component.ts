import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';
import { CertificationProcessService, CertificationProcess } from '../../core/services/certification-process.service';
import { EstadoComponent } from '../../shared/estado/estado.component';

type ViewMode = 'list' | 'process';

/**
 * "Mis Grupos" — de solo lectura para el candidato: ya no existe aquí el
 * autoservicio "+Nueva solicitud"; el candidato ve directamente los grupos
 * (procesos de certificación) a los que un administrador ya lo asignó junto
 * con un evaluador, a partir de su Ficha de Registro (ver
 * FichaRegistroAdminComponent → "Formar Grupo").
 */
import { PanelLayoutService } from '../../core/services/panel-layout.service';
import { estadoProceso } from '../../core/utils/estados-proceso';
@Component({
  selector: 'app-mi-certificacion',
  standalone: true,
  imports: [EstadoComponent, CommonModule, DatePipe, ProcessWorkspaceComponent],
  templateUrl: './mi-certificacion.component.html',
  styleUrl: './mi-certificacion.component.css',
})
export class MiCertificacionComponent implements OnInit {
  /** Expediente abierto en la URL (?exp=) para restaurarlo al recargar. */
  private readonly panel = inject(PanelLayoutService);
  private readonly svc = inject(CertificationProcessService);

  view = signal<ViewMode>('list');
  loading = signal(true);
  loadError = signal('');
  grupos = signal<CertificationProcess[]>([]);
  selectedProcessId = signal<string | null>(null);

  async ngOnInit() {
    const exp = this.panel.expedienteEnUrl();
    if (exp) { this.selectedProcessId.set(exp); this.view.set('process'); }
    await this.load();
  }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      this.grupos.set(await this.svc.listMine());
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    }
    this.loading.set(false);
  }

  statusLabel(s: string): string { return estadoProceso(s); }

  openProcess(g: CertificationProcess) {
    this.selectedProcessId.set(g.id);
    this.view.set('process');
  }

  onProcessClosed() {
    this.view.set('list');
    this.load();
  }
}
