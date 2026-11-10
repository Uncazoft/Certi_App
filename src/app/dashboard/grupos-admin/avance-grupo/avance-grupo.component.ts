import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { InicioService, ExpedienteInicio, EtapaRuta, ActorTurno } from '../../../core/services/inicio.service';
import { EstadoComponent } from '../../../shared/estado/estado.component';
import { STAGE_INFO } from '../../../shared/process-workspace/process-workspace.component';
import { apiErrorMessage } from '../../../core/utils/api-error';
import { celdaCsv } from '../participantes-grupo/participantes-grupo.component';

/** Los 3 estados de la matriz (como el índice de curso de Moodle). */
export type Celda = 'hecha' | 'en_curso' | 'pendiente';

export function celdaDe(r: EtapaRuta | undefined): Celda {
  if (!r) return 'pendiente';
  if (r.estado === 'hecha') return 'hecha';
  return r.estado === 'te_toca' || r.estado === 'en_espera' ? 'en_curso' : 'pendiente';
}

const QUIEN: Record<ActorTurno, string> = { CANDIDATO: 'al candidato', EVALUADOR: 'al evaluador', ADMIN: 'a la administración' };
const ETIQUETA: Record<Celda, string> = { hecha: 'Hecha', en_curso: 'En curso', pendiente: 'Pendiente' };

export interface Alerta { accion: string; actor: ActorTurno; n: number }

/**
 * Pestaña Avance: matriz candidatos × etapas con 3 estados y alertas de lo
 * que espera al evaluador o a la administración (inspirado en
 * report/progress y el resumen de actividades de Moodle). Un clic en una
 * celda abre el expediente en esa etapa.
 */
@Component({
  selector: 'app-avance-grupo',
  standalone: true,
  imports: [EstadoComponent],
  templateUrl: './avance-grupo.component.html',
  styleUrl: './avance-grupo.component.css',
})
export class AvanceGrupoComponent implements OnInit {
  private readonly inicio = inject(InicioService);

  groupId = input.required<string>();
  nombreGrupo = input('grupo');
  /** Abre el expediente en la etapa indicada. */
  abrir = output<{ processId: string; etapa: string }>();

  filas = signal<ExpedienteInicio[]>([]);
  cargando = signal(true);
  error = signal('');
  verCancelados = signal(false);

  readonly etiqueta = ETIQUETA;

  visibles = computed(() => this.filas().filter(f => this.verCancelados() || f.status !== 'CANCELADO'));

  /** Columnas: las etapas en el orden del expediente (unión de todos). */
  etapas = computed(() => {
    const vistas = new Map<string, string>();
    for (const f of this.filas()) for (const r of f.ruta ?? []) if (!vistas.has(r.codigo)) vistas.set(r.codigo, r.nombre);
    return [...vistas].map(([codigo, nombre]) => ({ codigo, nombre, corto: STAGE_INFO[codigo]?.short ?? nombre }));
  });

  /** Cuántos tienen hecha cada etapa (fila de totales). */
  hechasPor = computed(() => {
    const m = new Map<string, number>();
    for (const f of this.visibles()) for (const r of f.ruta ?? []) if (r.estado === 'hecha') m.set(r.codigo, (m.get(r.codigo) ?? 0) + 1);
    return m;
  });

  /** Lo que espera al evaluador o a la administración, agrupado por acción. */
  alertas = computed<Alerta[]>(() => {
    const m = new Map<string, Alerta>();
    for (const f of this.visibles()) {
      if (f.inscripcion === 'suspendida') continue;
      for (const p of f.turno.pasos) {
        if (p.actor === 'CANDIDATO') continue;
        const k = `${p.actor}:${p.accion}`;
        const a = m.get(k) ?? { accion: p.accion, actor: p.actor, n: 0 };
        a.n++;
        m.set(k, a);
      }
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  });

  async ngOnInit() { await this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try { this.filas.set(await this.inicio.participantesDeGrupo(this.groupId())); }
    catch (e) { this.error.set(apiErrorMessage(e)); }
    finally { this.cargando.set(false); }
  }

  rutaDe(f: ExpedienteInicio, codigo: string) { return f.ruta?.find(r => r.codigo === codigo); }
  celda(f: ExpedienteInicio, codigo: string): Celda { return celdaDe(this.rutaDe(f, codigo)); }

  /** Texto de la celda para el lector de pantalla y el tooltip. */
  detalle(f: ExpedienteInicio, e: { codigo: string; nombre: string }): string {
    const c = this.celda(f, e.codigo);
    let txt = `${f.candidato ?? f.folio} · ${e.nombre}: ${ETIQUETA[c]}`;
    if (c === 'en_curso' && f.turno.pasos.length) {
      txt += ` — le toca ${QUIEN[f.turno.pasos[0].actor]}: ${f.turno.pasos.map(p => p.accion).join('; ')}`;
    }
    return txt;
  }

  quien(a: Alerta) { return a.actor === 'ADMIN' ? 'Administración' : 'Evaluador'; }

  exportarCsv() {
    const cols = this.etapas();
    const lineas = [
      ['Folio', 'Candidato', ...cols.map(c => c.nombre)],
      ...this.visibles().map(f => [f.folio, f.candidato ?? '', ...cols.map(c => ETIQUETA[this.celda(f, c.codigo)])]),
    ].map(l => l.map(celdaCsv).join(','));
    const blob = new Blob(['﻿' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `avance-${this.nombreGrupo().replace(/[^\w-]+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
