import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { InicioService, ExpedienteInicio, ActorTurno } from '../../../core/services/inicio.service';
import { CertificationProcessService, ResultadoLote } from '../../../core/services/certification-process.service';
import { StagesService } from '../../../core/services/stages.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { EstadoComponent } from '../../../shared/estado/estado.component';
import { apiErrorMessage } from '../../../core/utils/api-error';
import { estadoProceso } from '../../../core/utils/estados-proceso';
import { PaginadorComponent, paginar } from '../../../shared/paginador/paginador.component';

/** Grupo al que se puede mover a alguien (mismo estándar, no archivado). */
export interface DestinoMover { id: string; nombre: string; evaluador: string; libres: number | null }

type FiltroEstado = 'abiertos' | 'suspendidos' | 'cerrados' | 'todos';
type Accion = '' | 'recordar' | 'etapa' | 'mover' | 'suspender' | 'reactivar' | 'baja';

/** Etapas que se suelen abrir a varios candidatos a la vez (mismas que en Mis procesos). */
const ETAPAS_ABRIR = [
  { code: 'DIAGNOSTICO', titulo: 'Diagnóstico' },
  { code: 'CARTA_COMPROMISO', titulo: 'Carta de interés' },
  { code: 'PREPARACION_EVALUACION', titulo: 'Plan de evaluación' },
  { code: 'RECOPILACION_EVIDENCIAS', titulo: 'Recopilación de evidencias' },
  { code: 'PRESENTACION_RESULTADOS', titulo: 'Presentación de resultados' },
];
const ACTORES: { id: ActorTurno; etiqueta: string }[] = [
  { id: 'CANDIDATO', etiqueta: 'Candidato' },
  { id: 'EVALUADOR', etiqueta: 'Evaluador' },
  { id: 'ADMIN', etiqueta: 'Administración' },
];
const CERRADOS = ['CIERRE', 'CANCELADO'];

/** Días desde una fecha ISO (0 si no hay fecha). */
export function diasDesde(iso: string | null | undefined, ahora = Date.now()): number {
  return iso ? Math.max(0, Math.floor((ahora - new Date(iso).getTime()) / 86_400_000)) : 0;
}

/** Celda CSV: entre comillas y con las comillas internas duplicadas. */
export function celdaCsv(v: unknown): string {
  // Un nombre como =HYPERLINK(...) no debe ejecutarse como fórmula al abrirlo en Excel.
  const s = String(v ?? '').replace(/^([=+\-@\t\r])/, "'$1");
  return `"${s.replace(/"/g, '""')}"`;
}

/**
 * Pestaña Participantes del grupo: filtros (texto, etapa, a quién le toca,
 * estado, días sin movimiento), "seleccionar a los N" y acciones en lote con
 * el resultado de cada persona. Inspirado en la página de participantes de
 * Moodle (user/index.php).
 */
@Component({
  selector: 'app-participantes-grupo',
  standalone: true,
  imports: [PaginadorComponent, EstadoComponent],
  templateUrl: './participantes-grupo.component.html',
  styleUrl: './participantes-grupo.component.css',
})
export class ParticipantesGrupoComponent implements OnInit {
  readonly pag = paginar(() => this.filtradas());
  private readonly inicio = inject(InicioService);
  private readonly procesos = inject(CertificationProcessService);
  private readonly stages = inject(StagesService);
  private readonly confirm = inject(ConfirmDialogService);

  groupId = input.required<string>();
  nombreGrupo = input('grupo');
  destinos = input<DestinoMover[]>([]);
  abrir = output<string>();
  /** Algo cambió (movidos, bajas…): el padre recarga su lista. */
  cambio = output<void>();

  readonly etapasAbrir = ETAPAS_ABRIR;
  readonly actores = ACTORES;
  readonly estadoLabel = estadoProceso;

  filas = signal<ExpedienteInicio[]>([]);
  cargando = signal(true);
  error = signal('');

  texto = signal('');
  etapa = signal('');
  toca = signal<ActorTurno | ''>('');
  estado = signal<FiltroEstado>('abiertos');
  dias = signal(0);

  seleccion = signal<ReadonlySet<string>>(new Set());
  accion = signal<Accion>('');
  etapaAbrir = signal(ETAPAS_ABRIR[0].code);
  destinoId = signal('');
  forzar = signal(false);
  motivo = signal('');
  trabajando = signal(false);
  resultado = signal<{ titulo: string; ok: number; fallos: string[] } | null>(null);

  etapas = computed(() => {
    const m = new Map<string, string>();
    for (const f of this.filas()) if (f.turno.etapaActual) m.set(f.turno.etapaActual, f.etapaNombre ?? f.turno.etapaActual);
    return [...m].map(([code, nombre]) => ({ code, nombre }));
  });

  filtradas = computed(() => {
    const q = this.texto().trim().toLowerCase();
    return this.filas().filter(f => {
      const cerrado = CERRADOS.includes(f.status);
      const suspendido = f.inscripcion === 'suspendida';
      const est = this.estado();
      if (est === 'abiertos' && (cerrado || suspendido)) return false;
      if (est === 'suspendidos' && !suspendido) return false;
      if (est === 'cerrados' && !cerrado) return false;
      if (this.etapa() && f.turno.etapaActual !== this.etapa()) return false;
      if (this.toca() && !f.turno.pasos.some(p => p.actor === this.toca())) return false;
      if (this.dias() && (!f.turno.desde || diasDesde(f.turno.desde) < this.dias())) return false;
      return !q || [f.candidato, f.email, f.folio].some(v => (v ?? '').toLowerCase().includes(q));
    });
  });

  elegidas = computed(() => this.filtradas().filter(f => this.seleccion().has(f.id)));
  todasElegidas = computed(() => this.filtradas().length > 0 && this.elegidas().length === this.filtradas().length);
  hayFiltro = computed(() => !!(this.texto() || this.etapa() || this.toca() || this.dias() || this.estado() !== 'abiertos'));
  destino = computed(() => this.destinos().find(d => d.id === this.destinoId()) ?? null);
  /** Mover rebasa el cupo del destino: hay que forzar con motivo. */
  rebasaCupo = computed(() => {
    const d = this.destino();
    return !!d && d.libres !== null && this.elegidas().length > d.libres;
  });

  async ngOnInit() { await this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try { this.filas.set(await this.inicio.participantesDeGrupo(this.groupId())); }
    catch (e) { this.error.set(apiErrorMessage(e)); }
    finally { this.cargando.set(false); }
  }

  limpiarFiltros() {
    this.texto.set(''); this.etapa.set(''); this.toca.set(''); this.dias.set(0); this.estado.set('abiertos');
  }

  alternar(id: string) {
    this.seleccion.update(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  /** "Seleccionar a los N": todos los que pasan el filtro, no solo los visibles en pantalla. */
  alternarTodas() {
    this.seleccion.set(this.todasElegidas() ? new Set() : new Set(this.filtradas().map(f => f.id)));
  }

  dias_(f: ExpedienteInicio) { return diasDesde(f.turno.desde); }
  leToca(f: ExpedienteInicio) {
    const a = f.turno.pasos[0]?.actor;
    return a ? ACTORES.find(x => x.id === a)?.etiqueta ?? a : '—';
  }

  elegirAccion(a: Accion) {
    this.accion.set(a);
    this.motivo.set('');
    this.forzar.set(false);
    this.resultado.set(null);
  }

  private nombre(id: string) {
    const f = this.filas().find(x => x.id === id);
    return f?.candidato ?? f?.folio ?? id;
  }

  /** Corre la acción por persona sin frenar si una falla, y junta el resultado. */
  private async porPersona(titulo: string, accion: (f: ExpedienteInicio) => Promise<void>) {
    let ok = 0;
    const fallos: string[] = [];
    for (const f of this.elegidas()) {
      try { await accion(f); ok++; }
      catch (e) { fallos.push(`${f.candidato ?? f.folio}: ${e instanceof Error ? e.message : apiErrorMessage(e)}`); }
    }
    return { titulo, ok, fallos };
  }

  private deLote(titulo: string, r: { ok: boolean; data?: ResultadoLote[]; error?: string }) {
    if (!r.ok || !r.data) return { titulo, ok: 0, fallos: [r.error ?? 'No se pudo completar la acción.'] };
    return {
      titulo,
      ok: r.data.filter(x => x.ok).length,
      fallos: r.data.filter(x => !x.ok).map(x => `${this.nombre(x.process_id)}: ${x.error}`),
    };
  }

  async ejecutar() {
    const ids = this.elegidas().map(f => f.id);
    const n = ids.length;
    if (!n || this.trabajando()) return;
    const a = this.accion();

    if (a === 'baja') {
      const ok = await this.confirm.ask({
        title: 'Dar de baja',
        message: `¿Cancelar el proceso de ${n} ${n === 1 ? 'candidato' : 'candidatos'}?`,
        detail: 'Se libera su solicitud para este estándar. Esta acción no se puede deshacer.',
        confirmText: 'Sí, dar de baja',
      });
      if (!ok) return;
    }
    if ((a === 'suspender' || (a === 'mover' && this.forzar())) && this.motivo().trim().length < 3) {
      this.resultado.set({ titulo: 'Falta el motivo', ok: 0, fallos: ['Escribe el motivo (al menos 3 caracteres).'] });
      return;
    }
    if (a === 'mover' && !this.destino()) {
      this.resultado.set({ titulo: 'Falta el grupo', ok: 0, fallos: ['Elige el grupo destino.'] });
      return;
    }

    this.trabajando.set(true);
    this.resultado.set(null);
    let r: { titulo: string; ok: number; fallos: string[] };
    switch (a) {
      case 'recordar':
        r = await this.porPersona('Recordatorios', async f => { await this.inicio.recordar(f.id); });
        break;
      case 'etapa': {
        const etapa = ETAPAS_ABRIR.find(e => e.code === this.etapaAbrir())!;
        r = await this.porPersona(`Abrir «${etapa.titulo}»`, async f => {
          const x = await this.stages.setStageCandidateAccess(f.id, etapa.code, true);
          if (!x.ok) throw new Error(x.error ?? 'No se pudo abrir la etapa.');
        });
        break;
      }
      case 'mover':
        r = this.deLote(`Mover a «${this.destino()!.nombre}»`,
          await this.procesos.moverDeGrupo(ids, this.destinoId(), this.forzar(), this.motivo().trim() || undefined));
        break;
      case 'suspender':
        r = this.deLote('Suspender inscripción', await this.procesos.cambiarInscripcion(ids, 'suspendida', this.motivo().trim()));
        break;
      case 'reactivar':
        r = this.deLote('Reactivar inscripción', await this.procesos.cambiarInscripcion(ids, 'activa'));
        break;
      case 'baja':
        r = await this.porPersona('Dar de baja', async f => {
          const x = await this.procesos.cancelProcess(f.id);
          if (!x.ok) throw new Error(x.error ?? 'No se pudo cancelar.');
        });
        break;
      default:
        this.trabajando.set(false);
        return;
    }
    this.trabajando.set(false);
    this.resultado.set(r);
    if (r.ok) {
      this.seleccion.set(new Set());
      await this.cargar();
      if (a === 'mover' || a === 'baja') this.cambio.emit();
    }
  }

  /** CSV de los seleccionados (o de todos los filtrados si no hay selección). */
  exportarCsv() {
    const filas = this.elegidas().length ? this.elegidas() : this.filtradas();
    const encabezado = ['Folio', 'Candidato', 'Correo', 'Etapa', 'Le toca a', 'Días en la etapa', 'Estado', 'Inscripción'];
    const lineas = filas.map(f => [
      f.folio, f.candidato, f.email, f.etapaNombre, this.leToca(f), f.turno.desde ? this.dias_(f) : '',
      estadoProceso(f.status), f.inscripcion === 'suspendida' ? 'Suspendida' : 'Activa',
    ].map(celdaCsv).join(','));
    // BOM para que Excel abra bien los acentos.
    const blob = new Blob(['﻿' + [encabezado.map(celdaCsv).join(','), ...lineas].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `participantes-${this.nombreGrupo().replace(/[^\w-]+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
