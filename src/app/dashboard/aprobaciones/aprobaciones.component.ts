import { Component, OnInit, computed, inject, output, signal } from '@angular/core';
import { AprobacionesService, SolicitudAprobacion } from '../../core/services/aprobaciones.service';
import { AuthService } from '../../core/services/auth.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';

const ACCION: Record<SolicitudAprobacion['action'], string> = {
  USER_DELETE: 'Eliminar usuario',
  GLOBAL_REVOKE: 'Cerrar todas las sesiones',
  GRANT_SUPER_ADMIN: 'Dar rol de super admin',
};
const ESTADO: Record<SolicitudAprobacion['status'], string> = {
  pendiente: 'Pendiente', ejecutando: 'Ejecutando', ejecutada: 'Aprobada y ejecutada', fallida: 'Aprobada, pero falló',
  rechazada: 'Rechazada', cancelada: 'Cancelada', vencida: 'Venció sin respuesta',
};
const fechaHora = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * Bandeja de doble aprobación (super admin): las acciones críticas que pidió
 * otro super admin esperan aquí. Aprobar pide la contraseña; quien pidió no
 * puede aprobar lo suyo (el backend también lo impide).
 */
@Component({
  selector: 'app-aprobaciones',
  standalone: true,
  imports: [PaginadorComponent],
  templateUrl: './aprobaciones.component.html',
  styleUrl: './aprobaciones.component.css',
})
export class AprobacionesComponent implements OnInit {
  readonly pagHistorial = paginar(() => this.historial());
  private readonly svc = inject(AprobacionesService);
  private readonly auth = inject(AuthService);
  /** Avisa al Centro de control para que actualice sus cifras. */
  cambio = output<void>();

  cargando = signal(true);
  error = signal('');
  disponible = signal(true);
  solicitudes = signal<SolicitudAprobacion[]>([]);
  verHistorial = signal(false);

  /** Solicitud en la que se está decidiendo y con qué. */
  activa = signal<{ id: string; modo: 'aprobar' | 'rechazar' } | null>(null);
  password = signal('');
  motivo = signal('');
  enviando = signal(false);
  errorAccion = signal('');
  aviso = signal('');

  private yo = computed(() => this.auth.currentUser()?.id ?? '');
  pendientes = computed(() => this.solicitudes().filter(s => s.status === 'pendiente'));
  paraMi = computed(() => this.pendientes().filter(s => s.requested_by !== this.yo()));
  mias = computed(() => this.pendientes().filter(s => s.requested_by === this.yo()));
  historial = computed(() => this.solicitudes().filter(s => s.status !== 'pendiente'));

  ngOnInit() { void this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try {
      const r = await this.svc.listar();
      this.disponible.set(r.disponible);
      this.solicitudes.set(r.solicitudes);
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.cargando.set(false);
    }
  }

  abrir(id: string, modo: 'aprobar' | 'rechazar') {
    this.activa.set({ id, modo });
    this.password.set('');
    this.motivo.set('');
    this.errorAccion.set('');
  }
  cerrar() { this.activa.set(null); }

  async confirmar() {
    const a = this.activa();
    if (!a) return;
    this.enviando.set(true);
    this.errorAccion.set('');
    try {
      const r = a.modo === 'aprobar' ? await this.svc.aprobar(a.id, this.password()) : await this.svc.rechazar(a.id, this.motivo().trim());
      this.aviso.set(r.message);
      this.activa.set(null);
      await this.cargar();
      this.cambio.emit();
    } catch (err) {
      this.errorAccion.set(apiErrorMessage(err));
      // Si falló al ejecutar, la solicitud cambió de estado: se recarga para verlo.
      await this.cargar();
    } finally {
      this.enviando.set(false);
    }
  }

  async cancelar(id: string) {
    try {
      const r = await this.svc.cancelar(id);
      this.aviso.set(r.message);
      await this.cargar();
      this.cambio.emit();
    } catch (err) {
      this.aviso.set(apiErrorMessage(err));
    }
  }

  accion(a: SolicitudAprobacion['action']) { return ACCION[a] ?? a; }
  estado(s: SolicitudAprobacion['status']) { return ESTADO[s] ?? s; }
  fecha(f: string | null) { if (!f) return ''; const d = new Date(f); return isNaN(d.getTime()) ? f : fechaHora.format(d); }
  puedeConfirmar() {
    const a = this.activa();
    if (!a || this.enviando()) return false;
    return a.modo === 'aprobar' ? this.password().length > 0 : this.motivo().trim().length >= 5;
  }
}
