import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { EstadoSistema, RevisionIntegridad, SistemaService } from '../../core/services/sistema.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { accionAuditoria } from '../../core/utils/acciones-auditoria';
import { estadoProceso } from '../../core/utils/estados-proceso';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { CerrarSesionesComponent } from '../../shared/cerrar-sesiones/cerrar-sesiones.component';
import { AprobacionesComponent } from '../aprobaciones/aprobaciones.component';

const ORDEN_SEVERIDAD = { alta: 0, media: 1, info: 2 } as const;
const ROLES: Record<string, string> = { SUPER_ADMIN: 'Super admin', ADMIN: 'Administración', EVALUADOR: 'Evaluadores', CANDIDATO: 'Candidatos' };
const fechaHora = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const diaCorto = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric' });

/**
 * Centro de control del super admin: salud del backend, seguridad de accesos,
 * actividad y usuarios, con datos reales de GET /api/sistema/estado. Lo que el
 * backend no puede medir aparece como limitación, no como un número.
 */
@Component({
  selector: 'app-centro-control',
  standalone: true,
  imports: [EstadoComponent, CerrarSesionesComponent, AprobacionesComponent],
  templateUrl: './centro-control.component.html',
  styleUrl: './centro-control.component.css',
})
export class CentroControlComponent implements OnInit {
  private readonly svc = inject(SistemaService);

  estado = signal<EstadoSistema | null>(null);
  cargando = signal(true);
  error = signal('');
  /** Diálogo de emergencia: cerrar las sesiones de todos. */
  cierreGlobal = signal(false);

  /** Revisión de integridad: se corre a pedido porque lee varias tablas completas. */
  integridad = signal<RevisionIntegridad | null>(null);
  revisando = signal(false);
  errorIntegridad = signal('');
  problemas = computed(() => (this.integridad()?.hallazgos ?? [])
    .filter(h => h.total > 0)
    .sort((a, b) => ORDEN_SEVERIDAD[a.severidad] - ORDEN_SEVERIDAD[b.severidad] || b.total - a.total));
  sinProblemas = computed(() => (this.integridad()?.hallazgos ?? []).filter(h => h.total === 0));
  totalRevisados = computed(() => Object.values(this.integridad()?.revisados ?? {}).reduce((n, v) => n + v, 0));

  sinProblemasTexto() { return this.sinProblemas().map(h => h.titulo.toLowerCase()).join(' · '); }

  async revisarIntegridad() {
    this.revisando.set(true);
    this.errorIntegridad.set('');
    try { this.integridad.set(await this.svc.integridad()); }
    catch (err) { this.errorIntegridad.set(apiErrorMessage(err)); }
    finally { this.revisando.set(false); }
  }

  /** Escala de la gráfica de actividad. */
  maxDia = computed(() => Math.max(1, ...(this.estado()?.actividad.porDia ?? []).map(d => d.acciones + d.accesos)));
  totalArchivos = computed(() => (this.estado()?.almacenamiento.porTipo ?? []).reduce((n, t) => n + t.archivos, 0));
  totalBytes = computed(() => (this.estado()?.almacenamiento.porTipo ?? []).reduce((n, t) => n + t.bytes, 0));
  roles = computed(() => Object.entries(this.estado()?.usuarios.porRol ?? {}).sort((a, b) => b[1] - a[1]));
  procesos = computed(() => Object.entries(this.estado()?.procesos ?? {}).sort((a, b) => b[1] - a[1]));

  ngOnInit() { void this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try {
      this.estado.set(await this.svc.estado());
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.cargando.set(false);
    }
  }

  accion(a: string) { return accionAuditoria(a); }
  rol(r: string) { return ROLES[r] ?? r; }
  estadoProceso(s: string) { return estadoProceso(s); }
  fecha(f: string) { const d = new Date(f); return isNaN(d.getTime()) ? f : fechaHora.format(d); }
  dia(f: string) { const d = new Date(`${f}T12:00:00`); return isNaN(d.getTime()) ? f : diaCorto.format(d).replace('.', ''); }
  alto(n: number) { return Math.round(n / this.maxDia() * 100); }

  tamano(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
    return `${(bytes / 1073741824).toFixed(2)} GB`;
  }

  activoHace(segundos: number): string {
    const h = Math.floor(segundos / 3600), d = Math.floor(h / 24);
    if (d >= 1) return `${d} ${d === 1 ? 'día' : 'días'}`;
    if (h >= 1) return `${h} h`;
    return `${Math.max(1, Math.floor(segundos / 60))} min`;
  }
}
