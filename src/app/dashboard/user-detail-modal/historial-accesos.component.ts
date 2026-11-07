import { Component, inject, input, signal } from '@angular/core';
import { AccesosService, HistorialAccesos } from '../../core/services/accesos.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { accionAuditoria } from '../../core/utils/acciones-auditoria';

const fechaHora = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * Accesos de un usuario dentro de su ficha: último inicio de sesión, intentos
 * fallidos, IPs, bloqueo actual (con opción de quitarlo) y los cambios que la
 * administración hizo sobre su cuenta. Se carga a pedido.
 */
@Component({
  selector: 'app-historial-accesos',
  standalone: true,
  template: `
    <section class="ha" aria-labelledby="ha-h">
      <div class="ha-head">
        <h4 id="ha-h" class="udm-subtitle">Accesos</h4>
        <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" [disabled]="cargando()" (click)="cargar()">
          {{ cargando() ? 'Cargando…' : (datos() ? 'Actualizar' : 'Ver historial de accesos') }}
        </button>
      </div>
      @if (error()) { <p class="ha-error" role="alert">{{ error() }}</p> }
      @if (aviso()) { <p class="ha-ok" role="status">{{ aviso() }}</p> }
      @if (datos(); as d) {
        @if (d.bloqueo.bloqueada) {
        <div class="ha-bloqueo" role="status">
          <span><strong>Cuenta bloqueada</strong> por {{ d.bloqueo.fallosRecientes }} intentos fallidos, hasta las {{ hora(d.bloqueo.desbloqueaEn) }}.</span>
          <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" [disabled]="desbloqueando()" (click)="desbloquear()">
            {{ desbloqueando() ? 'Quitando…' : 'Quitar bloqueo' }}
          </button>
        </div>
        }
        <dl class="ha-resumen">
          <div><dt>Último acceso</dt><dd>{{ d.ultimoAcceso ? fecha(d.ultimoAcceso.fecha) : 'Nunca' }}@if (d.ultimoAcceso?.ip) { <span> · {{ d.ultimoAcceso?.ip }}</span> }</dd></div>
          <div><dt>Intentos fallidos (7 días)</dt><dd [class.alerta]="d.fallos7d > 0">{{ d.fallos7d }}</dd></div>
          <div><dt>IPs de acceso (7 días)</dt><dd>{{ d.ips7d.length ? d.ips7d.join(', ') : '—' }}</dd></div>
          @if (d.sesionesCerradasDesde) { <div><dt>Sesiones cerradas por última vez</dt><dd>{{ fecha(d.sesionesCerradasDesde) }}</dd></div> }
        </dl>
        @if (d.eventos.length) {
        <ul class="ha-eventos">
          @for (e of d.eventos; track e.id) {
          <li [attr.data-accion]="e.accion">
            <div>
              <strong>{{ accion(e.accion) }}</strong>
              <span>
                @if (e.por) { por {{ e.por }} }
                @if (e.ip) { · {{ e.ip }} }
                @if (e.detalle) { · {{ e.detalle }} }
              </span>
            </div>
            <em>{{ fecha(e.fecha) }}</em>
          </li>
          }
        </ul>
        } @else {
        <p class="ha-vacio">Sin accesos registrados todavía.</p>
        }
        @for (x of d.errores; track x) { <p class="ha-error">No se pudo leer parte del historial: {{ x }}</p> }
      }
    </section>
  `,
  styles: [`
    .ha { display: flex; flex-direction: column; gap: 0.6rem; }
    .ha-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }
    .ha-head h4 { margin: 0; }
    .ha-error { margin: 0; font-size: var(--fs-body-sm); color: var(--red-700); }
    .ha-ok { margin: 0; font-size: var(--fs-body-sm); color: var(--green-700); }
    .ha-vacio { margin: 0; font-size: var(--fs-body-sm); color: var(--color-text-muted); }
    .ha-bloqueo { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; padding: 0.6rem 0.8rem; border-radius: var(--radius-md); background: var(--red-50); border-left: 4px solid var(--red-600); font-size: var(--fs-body-sm); color: var(--red-800); }
    .ha-resumen { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 0.5rem; }
    .ha-resumen > div { padding: 0.55rem 0.7rem; border-radius: var(--radius-md); background: var(--slate-50); border: 1px solid var(--slate-100); }
    .ha-resumen dt { font-size: var(--fs-caption); font-weight: 800; color: var(--teal-700); }
    .ha-resumen dd { margin: 0.15rem 0 0; font-size: var(--fs-body-sm); color: var(--color-text); overflow-wrap: anywhere; }
    .ha-resumen dd span { color: var(--color-text-muted); }
    .ha-resumen dd.alerta { color: var(--amber-800); font-weight: 800; }
    .ha-eventos { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; max-height: 280px; overflow-y: auto; }
    .ha-eventos li { display: flex; gap: 0.75rem; padding: 0.45rem 0; border-top: 1px solid var(--slate-100); }
    .ha-eventos li:first-child { border-top: none; }
    .ha-eventos li div { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.1rem; }
    .ha-eventos strong { font-size: var(--fs-body-sm); color: var(--color-text); }
    .ha-eventos span { font-size: var(--fs-caption); color: var(--color-text-secondary); overflow-wrap: anywhere; }
    .ha-eventos em { font-style: normal; font-size: var(--fs-caption); color: var(--color-text-muted); white-space: nowrap; }
    .ha-eventos li[data-accion="LOGIN_FALLIDO"] strong,
    .ha-eventos li[data-accion="CUENTA_BLOQUEADA_TEMPORALMENTE"] strong { color: var(--amber-800); }
  `],
})
export class HistorialAccesosComponent {
  private readonly svc = inject(AccesosService);
  userId = input.required<string>();

  datos = signal<HistorialAccesos | null>(null);
  cargando = signal(false);
  desbloqueando = signal(false);
  error = signal('');
  aviso = signal('');

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try { this.datos.set(await this.svc.historial(this.userId())); }
    catch (err) { this.error.set(apiErrorMessage(err)); }
    finally { this.cargando.set(false); }
  }

  async desbloquear() {
    this.desbloqueando.set(true);
    this.error.set('');
    try {
      this.aviso.set((await this.svc.desbloquear(this.userId())).message);
      await this.cargar();
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.desbloqueando.set(false);
    }
  }

  accion(a: string) { return accionAuditoria(a); }
  fecha(f: string | null) { if (!f) return ''; const d = new Date(f); return isNaN(d.getTime()) ? f : fechaHora.format(d); }
  hora(f: string | null) { if (!f) return ''; const d = new Date(f); return isNaN(d.getTime()) ? f : d.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' }); }
}
