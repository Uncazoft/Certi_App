import { Component, computed, inject, OnInit, output, signal } from '@angular/core';
import { CargaEvaluador, CargaEvaluadores, InicioService } from '../../core/services/inicio.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { DestinoInicio } from './inicio-candidato.component';

type Orden = 'carga' | 'letoca' | 'evidencias' | 'nombre';

const FASE_TITULO: Record<string, string> = {
  inicio: 'Inicio', evaluacion: 'Evaluación', resultados: 'Resultados', certificacion: 'Certificación',
};

/**
 * Carga de evaluadores en el Inicio de la administración: cuántos
 * expedientes lleva cada uno, cuántos esperan algo de él, evidencias sin
 * revisar y si sus acreditaciones siguen vigentes. Sirve para repartir al
 * formar grupos y para ver a tiempo una acreditación por vencer.
 */
@Component({
  selector: 'app-carga-evaluadores',
  standalone: true,
  template: `
    <section class="ce ia-card" aria-labelledby="ce-h">
      <div class="ce-head">
        <div>
          <h2 id="ce-h">Carga de evaluadores</h2>
          <p>Quién tiene más trabajo, quién espera tu ayuda y qué acreditaciones vencen pronto.</p>
        </div>
        <div class="ce-controles">
          @if (datos()) {
          <label>
            <span class="sr-only">Ordenar</span>
            <select [value]="orden()" (change)="orden.set($any($event.target).value)" aria-label="Ordenar evaluadores">
              <option value="carga">Más expedientes</option>
              <option value="letoca">Más pendientes suyos</option>
              <option value="evidencias">Más evidencias sin revisar</option>
              <option value="nombre">Nombre</option>
            </select>
          </label>
          }
          <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" [disabled]="cargando()" (click)="cargar()">
            {{ cargando() ? 'Cargando…' : (datos() ? 'Actualizar' : 'Ver carga') }}
          </button>
        </div>
      </div>

      @if (error()) { <p class="ce-error" role="alert">{{ error() }}</p> }

      @if (datos(); as d) {
      <div class="ce-resumen">
        <span><strong>{{ activos().length }}</strong> evaluadores activos</span>
        <span><strong>{{ d.promedio }}</strong> expedientes en promedio</span>
        @if (d.sinEvaluador) { <span class="alerta"><strong>{{ d.sinEvaluador }}</strong> expedientes sin evaluador</span> }
        @if (conAlerta()) { <span class="alerta"><strong>{{ conAlerta() }}</strong> con acreditación por vencer o vencida</span> }
      </div>

      @if (!d.evaluadores.length) {
      <p class="ce-vacio">Todavía no hay usuarios con el rol de evaluador.</p>
      } @else {
      <ul class="ce-lista">
        @for (e of ordenados(); track e.id) {
        <li class="ce-fila" [class.inactivo]="!e.activo">
          <button type="button" class="ce-quien" (click)="ir.emit({ tab: 'usuarios', usuario: e.id })" [attr.aria-label]="'Ver a ' + e.nombre">
            <span class="ce-avatar" aria-hidden="true">{{ e.nombre.charAt(0).toUpperCase() }}</span>
            <span class="ce-quien-txt">
              <strong>{{ e.nombre }}</strong>
              <span>{{ e.estandares.length ? e.estandares.join(' · ') : 'Sin estándares vigentes' }}@if (!e.activo) { · Inactivo }</span>
            </span>
          </button>

          <div class="ce-barra" [attr.aria-label]="e.activos + ' expedientes activos'">
            <div class="ce-barra-pista">
              @for (f of e.porFase; track f.id) {
              @if (f.total) { <span [attr.data-fase]="f.id" [style.width.%]="ancho(f.total)" [title]="fase(f.id) + ': ' + f.total"></span> }
              }
            </div>
            <strong [class.sobre]="sobrecargado(e)">{{ e.activos }}</strong>
          </div>

          <div class="ce-datos">
            <span [class.dato-alerta]="e.leToca > 0" title="Expedientes que esperan algo del evaluador">Le toca: <strong>{{ e.leToca }}</strong></span>
            <span [class.dato-alerta]="e.evidenciasPorRevisar > 0" title="Evidencias que subieron sus candidatos y no ha revisado">Evidencias: <strong>{{ e.evidenciasPorRevisar }}</strong></span>
            <span title="Evaluaciones en los próximos 7 días">Semana: <strong>{{ e.evaluacionesSemana }}</strong></span>
          </div>

          <div class="ce-cred">
            @if (!e.credencialGeneral) {
            <span class="ce-chip mal">Sin credencial de evaluador</span>
            }
            @for (a of e.atencion; track a.nombre) {
            <span class="ce-chip" [class.mal]="a.estado !== 'por_vencer'" [title]="a.expires_at ? 'Vence el ' + fecha(a.expires_at) : ''">
              {{ a.nombre }} · {{ cuando(a.dias, a.estado) }}
            </span>
            }
            @if (e.credencialGeneral && !e.atencion.length) { <span class="ce-chip ok">Acreditaciones vigentes</span> }
          </div>
        </li>
        }
      </ul>
      <p class="ce-leyenda" aria-hidden="true">
        @for (f of fases; track f.id) { <span><i [attr.data-fase]="f.id"></i>{{ f.titulo }}</span> }
      </p>
      }
      }
    </section>
  `,
  styles: [`
    .ce { display: flex; flex-direction: column; gap: 0.85rem; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .ce-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.75rem; flex-wrap: wrap; }
    .ce-head h2 { margin: 0; font-size: var(--fs-h3, 1.1rem); color: var(--navy-900); }
    .ce-head p { margin: 0.15rem 0 0; font-size: var(--fs-caption); color: var(--color-text-muted); }
    .ce-controles { display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }
    .ce-controles select { padding: 0.4rem 0.55rem; border: 1px solid var(--slate-200); border-radius: var(--radius-md); background: #fff; font-size: var(--fs-body-sm); }
    .ce-error { margin: 0; color: var(--red-700); font-size: var(--fs-body-sm); }
    .ce-vacio { margin: 0; color: var(--color-text-muted); font-size: var(--fs-body-sm); }
    .ce-resumen { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; font-size: var(--fs-body-sm); color: var(--color-text-secondary); }
    .ce-resumen strong { color: var(--navy-900); }
    .ce-resumen .alerta, .ce-resumen .alerta strong { color: var(--amber-800); }
    .ce-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .ce-fila { display: grid; grid-template-columns: minmax(180px, 1.4fr) minmax(140px, 1fr) auto minmax(160px, 1.2fr); gap: 0.75rem; align-items: center; padding: 0.65rem 0; border-top: 1px solid var(--slate-100); }
    .ce-fila:first-child { border-top: none; }
    .ce-fila.inactivo { opacity: 0.55; }
    .ce-quien { display: flex; align-items: center; gap: 0.6rem; border: none; background: none; padding: 0; text-align: left; cursor: pointer; min-width: 0; }
    .ce-quien:hover strong { color: var(--teal-700); text-decoration: underline; }
    .ce-avatar { width: 32px; height: 32px; flex: none; border-radius: 50%; display: grid; place-items: center; background: var(--navy-800); color: #fff; font-weight: 800; font-size: 0.85rem; }
    .ce-quien-txt { display: flex; flex-direction: column; min-width: 0; }
    .ce-quien-txt strong { color: var(--navy-900); font-size: var(--fs-body-sm); }
    .ce-quien-txt span { font-size: var(--fs-caption); color: var(--color-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ce-barra { display: flex; align-items: center; gap: 0.5rem; }
    .ce-barra-pista { flex: 1; height: 10px; border-radius: 999px; background: var(--slate-100); display: flex; overflow: hidden; }
    .ce-barra-pista span, .ce-leyenda i { display: block; height: 100%; }
    [data-fase="inicio"] { background: var(--teal-400, #2dd4bf); }
    [data-fase="evaluacion"] { background: var(--navy-700, #1e3a8a); }
    [data-fase="resultados"] { background: var(--amber-500, #f59e0b); }
    [data-fase="certificacion"] { background: var(--green-600, #16a34a); }
    .ce-barra strong { min-width: 1.5rem; text-align: right; color: var(--navy-900); }
    .ce-barra strong.sobre { color: var(--red-700); }
    .ce-datos { display: flex; gap: 0.75rem; font-size: var(--fs-caption); color: var(--color-text-muted); white-space: nowrap; }
    .ce-datos strong { color: var(--color-text); }
    .ce-datos .dato-alerta strong { color: var(--amber-800); }
    .ce-cred { display: flex; flex-wrap: wrap; gap: 0.3rem; justify-content: flex-end; }
    .ce-chip { padding: 0.15rem 0.5rem; border-radius: 999px; font-size: 0.7rem; font-weight: 800; background: var(--amber-50); color: var(--amber-800); border: 1px solid var(--amber-300); white-space: nowrap; }
    .ce-chip.mal { background: var(--red-50); color: var(--red-700); border-color: var(--red-200, #fecaca); }
    .ce-chip.ok { background: var(--green-50, #f0fdf4); color: var(--green-700); border-color: var(--green-200, #bbf7d0); }
    .ce-leyenda { margin: 0; display: flex; flex-wrap: wrap; gap: 0.9rem; font-size: var(--fs-caption); color: var(--color-text-muted); }
    .ce-leyenda span { display: inline-flex; align-items: center; gap: 0.3rem; }
    .ce-leyenda i { width: 10px; height: 10px; border-radius: 3px; }
    @media (max-width: 900px) {
      .ce-fila { grid-template-columns: 1fr 1fr; }
      .ce-cred { justify-content: flex-start; grid-column: 1 / -1; }
    }
    @media (max-width: 560px) {
      .ce-fila { grid-template-columns: 1fr; }
      .ce-datos { flex-wrap: wrap; white-space: normal; }
    }
  `],
})
export class CargaEvaluadoresComponent implements OnInit {
  private readonly svc = inject(InicioService);
  ir = output<DestinoInicio>();

  readonly fases = Object.entries(FASE_TITULO).map(([id, titulo]) => ({ id, titulo }));
  datos = signal<CargaEvaluadores | null>(null);
  cargando = signal(false);
  error = signal('');
  orden = signal<Orden>('carga');

  activos = computed(() => this.datos()?.evaluadores.filter(e => e.activo) ?? []);
  conAlerta = computed(() => this.datos()?.evaluadores.filter(e => e.activo && (e.atencion.length || !e.credencialGeneral)).length ?? 0);
  private maxCarga = computed(() => Math.max(1, ...(this.datos()?.evaluadores.map(e => e.activos) ?? [1])));

  ordenados = computed(() => {
    const lista = [...(this.datos()?.evaluadores ?? [])];
    const o = this.orden();
    const clave = (e: CargaEvaluador) => o === 'letoca' ? e.leToca : o === 'evidencias' ? e.evidenciasPorRevisar : e.activos;
    return lista.sort((a, b) => Number(b.activo) - Number(a.activo)
      || (o === 'nombre' ? a.nombre.localeCompare(b.nombre) : clave(b) - clave(a) || a.nombre.localeCompare(b.nombre)));
  });

  async ngOnInit() { await this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try { this.datos.set(await this.svc.cargaEvaluadores()); }
    catch (e) { this.error.set(apiErrorMessage(e)); }
    finally { this.cargando.set(false); }
  }

  ancho(total: number) { return Math.round(total / this.maxCarga() * 100); }
  /** Más del doble del promedio: conviene asignar a otro. */
  sobrecargado(e: CargaEvaluador) { const p = this.datos()?.promedio ?? 0; return p > 0 && e.activos > p * 2 && e.activos >= 4; }
  fase(id: string) { return FASE_TITULO[id] ?? id; }
  cuando(dias: number | null, estado: string) {
    if (estado === 'revocada' || estado === 'cancelada') return estado;
    if (dias === null) return 'vencida';
    if (dias < 0) return `venció hace ${-dias} d`;
    if (dias === 0) return 'vence hoy';
    return `vence en ${dias} d`;
  }
  fecha(f: string) { const d = new Date(f); return isNaN(d.getTime()) ? f : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }); }
}
