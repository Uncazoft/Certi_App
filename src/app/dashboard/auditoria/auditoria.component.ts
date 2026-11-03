import { Component, inject, signal, OnInit } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AuditLogsService, AuditLogEntry } from '../../core/services/audit-logs.service';
import { EstadoComponent } from '../../shared/estado/estado.component';

/** Bitácora de auditoría (solo super admin): últimas acciones sensibles. */
@Component({
  selector: 'app-auditoria',
  standalone: true,
  imports: [DatePipe, EstadoComponent],
  templateUrl: './auditoria.component.html',
  styleUrl: './auditoria.component.css',
})
export class AuditoriaComponent implements OnInit {
  private readonly svc = inject(AuditLogsService);

  loading = signal(true);
  loadError = signal('');
  logs = signal<AuditLogEntry[]>([]);

  async ngOnInit() { await this.load(); }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      this.logs.set(await this.svc.list(150));
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    }
    this.loading.set(false);
  }

  metadataPreview(entry: AuditLogEntry): string {
    if (!entry.metadata) return '—';
    try { return JSON.stringify(entry.metadata); } catch { return '—'; }
  }
}
