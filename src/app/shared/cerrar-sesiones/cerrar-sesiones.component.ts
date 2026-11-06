import { Component, computed, inject, input, output, signal } from '@angular/core';
import { SistemaService } from '../../core/services/sistema.service';
import { apiErrorMessage } from '../../core/utils/api-error';

/**
 * Diálogo para cerrar sesiones.
 *  - Con `usuario`: cierra todas las sesiones de esa persona (pide motivo).
 *  - Sin `usuario`: emergencia, cierra las de todos menos la propia (pide
 *    contraseña y motivo). Solo super admin; el backend lo valida.
 * Todo queda en la auditoría con el motivo.
 */
@Component({
  selector: 'app-cerrar-sesiones',
  standalone: true,
  templateUrl: './cerrar-sesiones.component.html',
  styleUrl: './cerrar-sesiones.component.css',
})
export class CerrarSesionesComponent {
  private readonly svc = inject(SistemaService);

  usuario = input<{ id: string; full_name: string } | null>(null);
  cerrar = output<void>();

  motivo = signal('');
  password = signal('');
  enviando = signal(false);
  error = signal('');
  listo = signal('');

  global = computed(() => !this.usuario());
  /** El backend pide al menos 5 caracteres (10 en el cierre global). */
  minimo = computed(() => this.global() ? 10 : 5);
  puedeEnviar = computed(() => this.motivo().trim().length >= this.minimo() && (!this.global() || this.password().length > 0) && !this.enviando());

  async confirmar() {
    if (!this.puedeEnviar()) return;
    this.enviando.set(true);
    this.error.set('');
    try {
      const u = this.usuario();
      const r = u
        ? await this.svc.revocarSesionesUsuario(u.id, this.motivo().trim())
        : await this.svc.revocarTodas(this.password(), this.motivo().trim());
      this.listo.set(r.message);
      this.password.set('');
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.enviando.set(false);
    }
  }
}
