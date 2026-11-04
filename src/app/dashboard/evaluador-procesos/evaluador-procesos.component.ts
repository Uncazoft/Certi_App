import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';
import { CertificationProcessService, CertificationProcess } from '../../core/services/certification-process.service';
import { EstadoComponent } from '../../shared/estado/estado.component';

const STATUS_LABELS: Record<string, string> = {
  PREPARACION: 'Preparación', DIAGNOSTICO: 'Diagnóstico', EVALUACION: 'Evaluación',
  DICTAMEN: 'Dictamen emitido', RESULTADOS: 'Resultados presentados', TRAMITE: 'Trámite de certificado',
  EMISION: 'Certificado emitido', CIERRE: 'Cerrado', AUN_NO_COMPETENTE: 'Aún no competente', CANCELADO: 'Cancelado',
};

/**
 * Fila agregada: candidatos que comparten estándar del evaluador. No es una
 * entidad persistida — el grupo es momentáneo, dura lo que dura la
 * certificación de esos candidatos.
 */
interface GrupoAgregado {
  key: string;
  estandarCodigo: string;
  estandarNombre: string;
  cursoNombre: string;
  procesos: CertificationProcess[];
}

/**
 * "Mis Grupos" del evaluador — sus candidatos agrupados por estándar, con
 * acceso directo al expediente de cada uno y la opción de habilitarles el
 * acceso a su propio proceso.
 */
import { PanelLayoutService } from '../../core/services/panel-layout.service';
@Component({
  selector: 'app-evaluador-procesos',
  standalone: true,
  imports: [EstadoComponent, CommonModule, ProcessWorkspaceComponent],
  templateUrl: './evaluador-procesos.component.html',
  styleUrl: './evaluador-procesos.component.css',
})
export class EvaluadorProcesosComponent implements OnInit {
  /** Expediente abierto en la URL (?exp=) para restaurarlo al recargar. */
  private readonly panel = inject(PanelLayoutService);
  private readonly svc = inject(CertificationProcessService);

  loading = signal(true);
  loadError = signal('');
  procesos = signal<CertificationProcess[]>([]);
  selectedId = signal<string | null>(null);
  expandedKey = signal<string | null>(null);
  actionFeedback = signal('');

  async ngOnInit() {
    const exp = this.panel.expedienteEnUrl();
    if (exp) { this.selectedId.set(exp); }
    await this.load();
  }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      this.procesos.set(await this.svc.listMine());
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    }
    this.loading.set(false);
  }

  statusLabel(s: string): string { return STATUS_LABELS[s] ?? s; }

  open(id: string) { this.selectedId.set(id); }
  onClosed() { this.selectedId.set(null); this.load(); }

  grupos = computed<GrupoAgregado[]>(() => {
    const map = new Map<string, GrupoAgregado>();
    for (const p of this.procesos()) {
      const key = p.estandar_id;
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          estandarCodigo: p.estandares?.codigo ?? '',
          estandarNombre: p.estandares?.nombre ?? '',
          cursoNombre: p.courses?.name ?? '',
          procesos: [],
        };
        map.set(key, g);
      }
      g.procesos.push(p);
    }
    return Array.from(map.values());
  });

  toggleExpand(g: GrupoAgregado) {
    this.expandedKey.update(k => (k === g.key ? null : g.key));
    this.actionFeedback.set('');
  }

}
