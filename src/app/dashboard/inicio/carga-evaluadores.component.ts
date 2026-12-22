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
    <section class="ce-card" aria-labelledby="ce-h">
      <div class="ce-head">
        <div class="ce-head-title-wrap">
          <span class="ce-head-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>
              <circle cx="9" cy="7" r="4"/>
              <path d="M22 21v-2a4 4 0 0 0-3-3.87"/>
              <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
            </svg>
          </span>
          <div>
            <h2 id="ce-h">Carga de evaluadores</h2>
            <p>Distribución de expedientes, pendientes operativos y vigencia de acreditaciones.</p>
          </div>
        </div>
        <div class="ce-controles">
          @if (datos()) {
          <label class="ce-select-wrap">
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
        <span class="ce-stat-pill"><strong>{{ activos().length }}</strong> evaluadores activos</span>
        <span class="ce-stat-pill"><strong>{{ d.promedio }}</strong> expedientes promedio</span>
        @if (d.sinEvaluador) {
          <span class="ce-stat-pill alerta"><strong>{{ d.sinEvaluador }}</strong> expedientes sin evaluador</span>
        }
        @if (conAlerta()) {
          <span class="ce-stat-pill alerta"><strong>{{ conAlerta() }}</strong> con acreditación por vencer o vencida</span>
        }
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
              <span [title]="e.estandares.join(' · ')">{{ e.estandares.length ? e.estandares.length + (e.estandares.length === 1 ? ' estándar acreditado' : ' estándares acreditados') : 'Sin estándares vigentes' }}@if (!e.activo) { · Inactivo }</span>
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
    .ce-card {
      background: #ffffff;
      border: 1px solid var(--slate-200);
      border-top: 3px solid var(--navy-800);
      border-radius: 16px;
      box-shadow: 0 8px 24px -12px rgba(15, 23, 42, 0.08);
      padding: 1.35rem 1.5rem;
      display: flex;
      flex-direction: column;
      gap: 0.95rem;
      min-width: 0;
    }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .ce-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.85rem;
      flex-wrap: wrap;
      padding-bottom: 0.85rem;
      border-bottom: 1px solid var(--slate-100);
    }
    .ce-head-title-wrap {
      display: flex;
      align-items: center;
      gap: 0.8rem;
      min-width: 0;
    }
    .ce-head-icon {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      background: linear-gradient(135deg, var(--navy-900), var(--navy-800));
      color: var(--teal-400);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow: 0 4px 10px rgba(15, 23, 42, 0.14);
    }
    .ce-head h2 { margin: 0; font-size: 1rem; font-weight: 800; color: var(--navy-900); line-height: 1.25; }
    .ce-head p { margin: 0.15rem 0 0; font-size: 0.78rem; color: var(--slate-500); }
    .ce-controles { display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }
    .ce-controles select {
      padding: 0.4rem 0.65rem;
      border: var(--field-border);
      border-radius: var(--field-radius);
      background: #f8fafc;
      color: var(--navy-900);
      font-size: var(--fs-body-sm);
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
    }
    .ce-controles select:focus { outline: 2px solid var(--teal-500); outline-offset: 1px; }
    .ce-error {
      margin: 0;
      padding: 0.65rem 0.85rem;
      border-radius: var(--radius-md);
      background: var(--red-50);
      border: 1px solid var(--red-200);
      color: var(--red-700);
      font-size: var(--fs-body-sm);
    }
    .ce-vacio {
      margin: 0.25rem 0;
      padding: 1.25rem;
      border-radius: 12px;
      background: var(--slate-50);
      border: 1px dashed var(--slate-200);
      text-align: center;
      color: var(--slate-500);
      font-size: var(--fs-body-sm);
    }
    .ce-resumen { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .ce-stat-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.3rem 0.7rem;
      border-radius: 999px;
      background: var(--slate-50);
      border: 1px solid var(--slate-200);
      font-size: 0.78rem;
      color: var(--slate-600);
    }
    .ce-stat-pill strong { color: var(--navy-900); font-weight: 800; }
    .ce-stat-pill.alerta { background: var(--amber-50); border-color: #fde68a; color: var(--amber-800); }
    .ce-stat-pill.alerta strong { color: var(--amber-900); }
    .ce-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .ce-fila {
      display: grid;
      grid-template-columns: minmax(180px, 1.4fr) minmax(140px, 1fr) auto minmax(160px, 1.2fr);
      gap: 0.85rem;
      align-items: center;
      padding: 0.7rem 0.5rem;
      border-top: 1px solid var(--slate-100);
      border-radius: 10px;
      transition: background 0.15s ease;
    }
    .ce-fila:hover { background: #f8fafc; }
    .ce-fila:first-child { border-top: none; }
    .ce-fila.inactivo { opacity: 0.55; }
    .ce-quien { display: flex; align-items: center; gap: 0.65rem; border: none; background: none; padding: 0; text-align: left; cursor: pointer; min-width: 0; font-family: inherit; }
    .ce-quien:hover strong { color: var(--teal-700); text-decoration: underline; }
    .ce-avatar {
      width: 34px;
      height: 34px;
      flex: none;
      border-radius: 50%;
      display: grid;
      place-items: center;
      background: linear-gradient(135deg, var(--navy-900), var(--navy-700, #1e3a8a));
      color: var(--teal-300);
      font-weight: 800;
      font-size: 0.85rem;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.12);
    }
    .ce-quien-txt { display: flex; flex-direction: column; min-width: 0; }
    .ce-quien-txt strong { color: var(--navy-900); font-size: var(--fs-body-sm); font-weight: 700; }
    .ce-quien-txt span { font-size: var(--fs-caption); color: var(--slate-500); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ce-barra { display: flex; align-items: center; gap: 0.55rem; }
    .ce-barra-pista { flex: 1; height: 10px; border-radius: 999px; background: var(--slate-100); display: flex; overflow: hidden; }
    .ce-barra-pista span, .ce-leyenda i { display: block; height: 100%; }
    [data-fase="inicio"] { background: var(--teal-400, #60a5fa); }
    [data-fase="evaluacion"] { background: var(--teal-600, #2563eb); }
    [data-fase="resultados"] { background: #0284c7; }
    [data-fase="certificacion"] { background: var(--navy-900, #0f172a); }
    .ce-barra strong { min-width: 1.5rem; text-align: right; color: var(--navy-900); font-weight: 800; font-variant-numeric: tabular-nums; }
    .ce-barra strong.sobre { color: var(--red-700); }
    .ce-datos { display: flex; gap: 0.75rem; font-size: var(--fs-caption); color: var(--slate-500); white-space: nowrap; }
    .ce-datos strong { color: var(--navy-900); font-weight: 700; }
    .ce-datos .dato-alerta { color: var(--amber-700); }
    .ce-datos .dato-alerta strong { color: var(--amber-800); }
    .ce-cred { display: flex; flex-wrap: wrap; gap: 0.35rem; justify-content: flex-end; }
    .ce-chip { padding: 0.18rem 0.55rem; border-radius: 999px; font-size: var(--fs-caption); font-weight: 800; background: var(--amber-50); color: var(--amber-800); border: 1px solid #fde68a; white-space: nowrap; }
    .ce-chip.mal { background: var(--red-50); color: var(--red-700); border-color: var(--red-200, #fecaca); }
    .ce-chip.ok { background: #eff6ff; color: var(--teal-700); border-color: var(--teal-200); }
    .ce-leyenda {
      margin: 0.15rem 0 0;
      padding-top: 0.65rem;
      border-top: 1px solid var(--slate-100);
      display: flex;
      flex-wrap: wrap;
      gap: 0.9rem;
      font-size: var(--fs-caption);
      color: var(--slate-500);
    }
    .ce-leyenda span { display: inline-flex; align-items: center; gap: 0.35rem; font-weight: 600; }
    .ce-leyenda i { width: 10px; height: 10px; border-radius: 3px; }
    @media (max-width: 900px) {
      .ce-fila { grid-template-columns: 1fr 1fr; }
      .ce-cred { justify-content: flex-start; grid-column: 1 / -1; }
    }
    @media (max-width: 640px) {
      .ce-card { padding: 1.1rem; }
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
