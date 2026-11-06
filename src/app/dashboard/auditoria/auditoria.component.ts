import { Component, inject, signal, OnInit, computed } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AuditLogsService, AuditLogEntry, FiltrosAuditoria } from '../../core/services/audit-logs.service';
import { AuthService } from '../../core/services/auth.service';
import { ACCIONES_CONOCIDAS, accionAuditoria } from '../../core/utils/acciones-auditoria';
import { EstadoComponent } from '../../shared/estado/estado.component';

/** Registros por página. */
const PAGINA = 50;

/** Bitácora de auditoría (solo super admin) con filtros, paginación y exportación. */
@Component({
  selector: 'app-auditoria',
  standalone: true,
  imports: [DatePipe, EstadoComponent],
  templateUrl: './auditoria.component.html',
  styleUrl: './auditoria.component.css',
})
export class AuditoriaComponent implements OnInit {
  private readonly svc = inject(AuditLogsService);
  private readonly auth = inject(AuthService);

  loading = signal(true);
  cargandoMas = signal(false);
  exportando = signal(false);
  loadError = signal('');
  exportError = signal('');
  logs = signal<AuditLogEntry[]>([]);
  /** La última página vino llena: puede haber más. */
  hayMas = signal(false);
  /** Registro desplegado para ver su detalle. */
  abierto = signal<number | null>(null);

  filtros = signal<FiltrosAuditoria>({});
  usuarios = signal<{ id: string; full_name: string; email: string }[]>([]);
  readonly acciones = ACCIONES_CONOCIDAS.map(a => ({ valor: a, nombre: accionAuditoria(a) })).sort((a, b) => a.nombre.localeCompare(b.nombre));
  hayFiltros = computed(() => Object.values(this.filtros()).some(Boolean));

  async ngOnInit() {
    await Promise.all([this.load(), this.cargarUsuarios()]);
  }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    this.abierto.set(null);
    try {
      const filas = await this.svc.list(PAGINA, 0, this.filtros());
      this.logs.set(filas);
      this.hayMas.set(filas.length === PAGINA);
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    }
    this.loading.set(false);
  }

  async cargarMas() {
    this.cargandoMas.set(true);
    try {
      const filas = await this.svc.list(PAGINA, this.logs().length, this.filtros());
      this.logs.update(l => [...l, ...filas]);
      this.hayMas.set(filas.length === PAGINA);
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    }
    this.cargandoMas.set(false);
  }

  private async cargarUsuarios() {
    try { this.usuarios.set((await this.auth.getAllUsers()).map(u => ({ id: u.id, full_name: u.full_name, email: u.email }))); }
    catch { this.usuarios.set([]); }
  }

  fijar(campo: keyof FiltrosAuditoria, valor: string) {
    this.filtros.update(f => ({ ...f, [campo]: valor || undefined }));
  }
  aplicar() { void this.load(); }
  limpiar() { this.filtros.set({}); void this.load(); }

  async exportar() {
    this.exportando.set(true);
    this.exportError.set('');
    try { await this.svc.exportarCsv(this.filtros()); }
    catch (e: unknown) { this.exportError.set(e instanceof Error ? e.message : 'No se pudo exportar.'); }
    this.exportando.set(false);
  }

  alternar(id: number) { this.abierto.set(this.abierto() === id ? null : id); }
  accion(a: string) { return accionAuditoria(a); }

  /** Resumen corto del detalle para la tabla. */
  resumen(entry: AuditLogEntry): string {
    const d = entry.new_data;
    if (!d || !Object.keys(d).length) return '—';
    return Object.entries(d).slice(0, 3).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
  }
  json(v: unknown): string {
    try { return JSON.stringify(v, null, 2); } catch { return String(v); }
  }
}
