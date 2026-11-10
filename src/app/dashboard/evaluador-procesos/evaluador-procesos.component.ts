import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';
import { CertificationProcessService, CertificationProcess, PlanResumen } from '../../core/services/certification-process.service';
import { StagesService } from '../../core/services/stages.service';
import { InicioService } from '../../core/services/inicio.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { EvidencesService } from '../../core/services/evidences.service';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { SesionesGrupoComponent } from '../grupos-admin/sesiones-grupo/sesiones-grupo.component';
import { PanelLayoutService } from '../../core/services/panel-layout.service';
import { estadoProceso } from '../../core/utils/estados-proceso';
import { resolveCategoryMeta, CategoryMeta } from '../../shared/estandar-categories';

/**
 * Un grupo del evaluador: los expedientes de un mismo grupo real (`groups`).
 * Los que aún no tienen grupo se juntan por estándar.
 */
interface GrupoAgregado {
  key: string;
  estandarCodigo: string;
  estandarNombre: string;
  cursoNombre: string;
  /** Grupo real (null si los expedientes aún no tienen grupo). */
  groupId: string | null;
  procesos: CertificationProcess[];
}

/** Etapas que el evaluador suele abrir a todo el grupo a la vez. */
const ETAPAS_LOTE = [
  { code: 'DIAGNOSTICO', titulo: 'Diagnóstico' },
  { code: 'CARTA_COMPROMISO', titulo: 'Carta de interés' },
  { code: 'PREPARACION_EVALUACION', titulo: 'Plan de evaluación' },
  { code: 'RECOPILACION_EVIDENCIAS', titulo: 'Recopilación de evidencias' },
  { code: 'PRESENTACION_RESULTADOS', titulo: 'Presentación de resultados' },
];

type FiltroProcesos = 'todos' | 'revisar' | 'evaluacion' | 'dictamen' | 'concluidos';

function normalizar(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

/**
 * "Mis Procesos" del evaluador — sus candidatos agrupados por estándar, con
 * acceso directo al expediente de cada uno y la opción de habilitarles el
 * acceso a su propio proceso.
 */
@Component({
  selector: 'app-evaluador-procesos',
  standalone: true,
  imports: [EstadoComponent, CommonModule, ProcessWorkspaceComponent, SesionesGrupoComponent],
  templateUrl: './evaluador-procesos.component.html',
  styleUrl: './evaluador-procesos.component.css',
})
export class EvaluadorProcesosComponent implements OnInit {
  /** Expediente abierto en la URL (?exp=) para restaurarlo al recargar. */
  private readonly panel = inject(PanelLayoutService);
  private readonly svc = inject(CertificationProcessService);
  private readonly evidencias = inject(EvidencesService);
  private readonly stages = inject(StagesService);
  private readonly inicio = inject(InicioService);

  // ── Modo grupo ──────────────────────────────────────────────────────────
  readonly etapasLote = ETAPAS_LOTE;
  /** Grupo (estándar) en modo selección; uno a la vez. */
  modoGrupo = signal<string | null>(null);
  seleccion = signal<ReadonlySet<string>>(new Set());
  planes = signal<ReadonlyMap<string, PlanResumen>>(new Map());
  etapaLote = signal(ETAPAS_LOTE[0].code);
  planOrigen = signal('');
  planEnviar = signal(false);
  trabajando = signal('');
  resultadoLote = signal<{ titulo: string; ok: number; fallos: string[] } | null>(null);

  loading = signal(true);
  loadError = signal('');
  procesos = signal<CertificationProcess[]>([]);
  selectedId = signal<string | null>(null);
  expandedKey = signal<string | null>(null);
  actionFeedback = signal('');

  /** Búsqueda por nombre, correo, folio o estándar. */
  busqueda = signal('');
  filtro = signal<FiltroProcesos>('todos');
  readonly filtros: { id: FiltroProcesos; etiqueta: string }[] = [
    { id: 'todos', etiqueta: 'Todos' },
    { id: 'revisar', etiqueta: 'Con evidencias por revisar' },
    { id: 'evaluacion', etiqueta: 'En evaluación' },
    { id: 'dictamen', etiqueta: 'Dictamen' },
    { id: 'concluidos', etiqueta: 'Concluidos' },
  ];
  /** Evidencias pendientes por expediente (de la bandeja). */
  porRevisar = signal<ReadonlyMap<string, number>>(new Map());
  totalPorRevisar = computed(() => [...this.porRevisar().values()].reduce((a, b) => a + b, 0));
  hayFiltro = computed(() => !!this.busqueda().trim() || this.filtro() !== 'todos');

  totalCandidatos = computed(() => this.procesos().length);

  enEvaluacionCount = computed(() =>
    this.procesos().filter(p => ['PREPARACION', 'DIAGNOSTICO', 'EVALUACION'].includes(p.status)).length
  );

  enDictamenCount = computed(() =>
    this.procesos().filter(p => ['DICTAMEN', 'RESULTADOS'].includes(p.status)).length
  );

  concluidosCount = computed(() =>
    this.procesos().filter(p => ['EMISION', 'CIERRE'].includes(p.status)).length
  );

  async ngOnInit() {
    const exp = this.panel.expedienteEnUrl();
    if (exp) { this.selectedId.set(exp); }
    await this.load();
  }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      const [procesos] = await Promise.all([this.svc.listMine(), this.cargarPorRevisar(), this.cargarPlanes()]);
      this.procesos.set(procesos);
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    }
    this.loading.set(false);
  }

  private async cargarPlanes() {
    try { this.planes.set(new Map((await this.svc.planesMios()).map(p => [p.process_id, p]))); }
    catch { this.planes.set(new Map()); }
  }

  plan(p: CertificationProcess) { return this.planes().get(p.id) ?? null; }
  planEtiqueta(p: CertificationProcess): string {
    const s = this.plan(p)?.status;
    return s === 'aprobado' ? 'Plan acordado' : s === 'propuesto' ? 'Plan enviado' : s === 'borrador' ? 'Plan en borrador' : '';
  }

  entrarModoGrupo(g: GrupoAgregado) {
    this.modoGrupo.set(g.key);
    this.expandedKey.set(g.key);
    this.seleccion.set(new Set());
    this.resultadoLote.set(null);
    const conPlan = g.procesos.find(p => this.plan(p)?.status === 'aprobado') ?? g.procesos.find(p => this.plan(p));
    this.planOrigen.set(conPlan?.id ?? '');
  }
  salirModoGrupo() { this.modoGrupo.set(null); this.seleccion.set(new Set()); this.resultadoLote.set(null); }
  enModoGrupo(g: GrupoAgregado) { return this.modoGrupo() === g.key; }

  seleccionado(p: CertificationProcess) { return this.seleccion().has(p.id); }
  alternar(p: CertificationProcess) {
    this.seleccion.update(s => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; });
  }
  todosSeleccionados(g: GrupoAgregado) { return g.procesos.length > 0 && g.procesos.every(p => this.seleccion().has(p.id)); }
  alternarTodos(g: GrupoAgregado) {
    this.seleccion.set(this.todosSeleccionados(g) ? new Set() : new Set(g.procesos.map(p => p.id)));
  }
  /** Seleccionar rápido a los que les falta el plan. */
  seleccionarSinPlan(g: GrupoAgregado) {
    this.seleccion.set(new Set(g.procesos.filter(p => this.plan(p)?.status !== 'aprobado' && p.id !== this.planOrigen()).map(p => p.id)));
  }
  elegidos(g: GrupoAgregado) { return g.procesos.filter(p => this.seleccion().has(p.id)); }
  conPlan(g: GrupoAgregado) { return g.procesos.filter(p => this.plan(p)); }
  nombre(p: CertificationProcess) { return p.participants?.full_name ?? p.folio; }

  /** Corre una acción por candidato, sin frenar si uno falla, y resume el resultado. */
  private async enLote(titulo: string, casos: CertificationProcess[], accion: (p: CertificationProcess) => Promise<void>) {
    if (!casos.length || this.trabajando()) return;
    this.trabajando.set(titulo);
    this.resultadoLote.set(null);
    let ok = 0;
    const fallos: string[] = [];
    for (const p of casos) {
      try { await accion(p); ok++; }
      catch (e) { fallos.push(`${this.nombre(p)}: ${e instanceof Error ? e.message : apiErrorMessage(e)}`); }
    }
    this.trabajando.set('');
    this.resultadoLote.set({ titulo, ok, fallos });
  }

  async recordarLote(g: GrupoAgregado) {
    await this.enLote('Recordatorios', this.elegidos(g), async p => { await this.inicio.recordar(p.id); });
  }

  async abrirEtapaLote(g: GrupoAgregado) {
    const etapa = ETAPAS_LOTE.find(e => e.code === this.etapaLote());
    if (!etapa) return;
    await this.enLote(`Abrir «${etapa.titulo}»`, this.elegidos(g), async p => {
      const r = await this.stages.setStageCandidateAccess(p.id, etapa.code, true);
      if (!r.ok) throw new Error(r.error ?? 'No se pudo abrir la etapa.');
    });
  }

  async copiarPlanLote(g: GrupoAgregado) {
    const origen = g.procesos.find(p => p.id === this.planOrigen());
    const destinos = this.elegidos(g).filter(p => p.id !== origen?.id);
    if (!origen || !destinos.length || this.trabajando()) return;
    const enviar = this.planEnviar();
    const pregunta = enviar
      ? `¿Enviar el plan de ${this.nombre(origen)} a ${destinos.length} ${destinos.length === 1 ? 'candidato' : 'candidatos'}? Cada uno recibirá el aviso para aceptarlo.`
      : `¿Copiar el plan de ${this.nombre(origen)} como borrador a ${destinos.length} ${destinos.length === 1 ? 'candidato' : 'candidatos'}?`;
    if (!confirm(pregunta)) return;
    this.trabajando.set('Plan para el grupo');
    this.resultadoLote.set(null);
    const r = await this.stages.copiarPlan(origen.id, destinos.map(p => p.id), enviar);
    this.trabajando.set('');
    if (!r.ok || !r.data) { this.resultadoLote.set({ titulo: 'Plan para el grupo', ok: 0, fallos: [r.error ?? 'No se pudo copiar el plan.'] }); return; }
    const porId = new Map(g.procesos.map(p => [p.id, p]));
    this.resultadoLote.set({
      titulo: enviar ? 'Plan enviado' : 'Plan copiado como borrador',
      ok: r.data.copiados,
      fallos: r.data.resultados.filter(x => !x.ok).map(x => `${porId.get(x.process_id) ? this.nombre(porId.get(x.process_id)!) : x.process_id}: ${x.error}`),
    });
    await this.cargarPlanes();
  }

  /** Si la bandeja falla, la lista sigue funcionando sin los contadores. */
  private async cargarPorRevisar() {
    try {
      const { items } = await this.evidencias.bandeja('pendiente');
      const m = new Map<string, number>();
      for (const i of items) m.set(i.process_id, (m.get(i.process_id) ?? 0) + 1);
      this.porRevisar.set(m);
    } catch { this.porRevisar.set(new Map()); }
  }

  private coincide(p: CertificationProcess): boolean {
    const f = this.filtro();
    if (f === 'revisar' && !this.porRevisar().get(p.id)) return false;
    if (f === 'evaluacion' && !['PREPARACION', 'DIAGNOSTICO', 'EVALUACION'].includes(p.status)) return false;
    if (f === 'dictamen' && !['DICTAMEN', 'RESULTADOS'].includes(p.status)) return false;
    if (f === 'concluidos' && !['EMISION', 'CIERRE', 'TRAMITE', 'AUN_NO_COMPETENTE'].includes(p.status)) return false;
    const q = normalizar(this.busqueda());
    if (!q) return true;
    return normalizar([p.participants?.full_name, p.participants?.email, p.folio, p.estandares?.codigo, p.estandares?.nombre, p.groups?.name].join(' ')).includes(q);
  }

  /** Grupos con solo los candidatos que pasan la búsqueda y el filtro. */
  gruposVisibles = computed<GrupoAgregado[]>(() => this.grupos()
    .map(g => ({ ...g, procesos: g.procesos.filter(p => this.coincide(p)) }))
    .filter(g => g.procesos.length));
  coincidencias = computed(() => this.gruposVisibles().reduce((n, g) => n + g.procesos.length, 0));

  /** Con búsqueda o filtro se ven todos los grupos abiertos, para no tener que buscar dentro. */
  expandido(g: GrupoAgregado) { return this.hayFiltro() || this.expandedKey() === g.key; }
  pendientesDe(p: CertificationProcess) { return this.porRevisar().get(p.id) ?? 0; }
  pendientesGrupo(g: GrupoAgregado) { return g.procesos.reduce((n, p) => n + this.pendientesDe(p), 0); }
  limpiar() { this.busqueda.set(''); this.filtro.set('todos'); }

  categoryMeta(estandarNombre?: string): CategoryMeta {
    return resolveCategoryMeta(estandarNombre ?? '');
  }

  statusLabel(s: string): string { return estadoProceso(s); }

  open(id: string) { this.selectedId.set(id); }
  onClosed() { this.selectedId.set(null); this.load(); }

  grupos = computed<GrupoAgregado[]>(() => {
    const map = new Map<string, GrupoAgregado>();
    for (const p of this.procesos()) {
      const key = p.group_id ?? p.estandar_id;
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          estandarCodigo: p.estandares?.codigo ?? '',
          estandarNombre: p.estandares?.nombre ?? '',
          cursoNombre: p.groups?.name ?? p.courses?.name ?? '',
          groupId: p.group_id ?? null,
          procesos: [],
        };
        map.set(key, g);
      }
      g.procesos.push(p);
    }
    return Array.from(map.values());
  });

  /** Grupo con la sección de sesiones abierta. */
  sesionesDe = signal<string | null>(null);

  toggleExpand(g: GrupoAgregado) {
    this.expandedKey.update(k => (k === g.key ? null : g.key));
    this.actionFeedback.set('');
  }
}
