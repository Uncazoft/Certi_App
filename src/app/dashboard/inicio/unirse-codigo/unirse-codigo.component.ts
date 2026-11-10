import { Component, inject, output, signal } from '@angular/core';
import { CertificationProcessService, VistaPreviaCodigo } from '../../../core/services/certification-process.service';
import { apiErrorMessage } from '../../../core/utils/api-error';
import { MODALIDADES_GRUPO } from '../../../core/services/courses.service';

/** Mismo alfabeto que el backend: sin 0/O ni 1/I/L. */
const PATRON = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;

/** Quita espacios y guiones y pasa a mayúsculas (el código se suele dictar o copiar con espacios). */
export function limpiarCodigo(v: string): string {
  return v.toUpperCase().replace(/[\s-]/g, '');
}

/**
 * "¿Te dieron un código de grupo?": el candidato escribe el código, ve el
 * grupo (sede, fechas, evaluador) y confirma para unirse. Moodle: enrol_self.
 */
@Component({
  selector: 'app-unirse-codigo',
  standalone: true,
  templateUrl: './unirse-codigo.component.html',
  styleUrl: './unirse-codigo.component.css',
})
export class UnirseCodigoComponent {
  private readonly procesos = inject(CertificationProcessService);

  /** Se unió: el padre abre el expediente nuevo. */
  unido = output<string>();

  codigo = signal('');
  vista = signal<VistaPreviaCodigo | null>(null);
  error = signal('');
  buscando = signal(false);
  uniendo = signal(false);

  valido() { return PATRON.test(limpiarCodigo(this.codigo())); }

  modalidad(m: string | null) { return MODALIDADES_GRUPO.find(x => x.id === m)?.etiqueta ?? ''; }

  fecha(f: string | null) {
    if (!f) return '';
    const [a, m, d] = f.slice(0, 10).split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  escribir(v: string) {
    this.codigo.set(v);
    this.vista.set(null);
    this.error.set('');
  }

  async buscar() {
    if (!this.valido() || this.buscando()) {
      if (!this.valido()) this.error.set('El código tiene 8 letras y números.');
      return;
    }
    this.buscando.set(true);
    this.error.set('');
    try { this.vista.set(await this.procesos.vistaPreviaCodigo(limpiarCodigo(this.codigo()))); }
    catch (e) { this.error.set(apiErrorMessage(e)); }
    finally { this.buscando.set(false); }
  }

  async unirse() {
    if (this.uniendo()) return;
    this.uniendo.set(true);
    this.error.set('');
    try {
      const r = await this.procesos.unirseConCodigo(limpiarCodigo(this.codigo()));
      this.unido.emit(r.process_id);
    } catch (e) {
      this.error.set(apiErrorMessage(e));
    } finally {
      this.uniendo.set(false);
    }
  }
}
