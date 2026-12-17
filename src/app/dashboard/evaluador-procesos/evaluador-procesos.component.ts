import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';
import { CertificationProcessService, CertificationProcess, PlanResumen } from '../../core/services/certification-process.service';
import { EvidencesService } from '../../core/services/evidences.service';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { SesionesGrupoComponent } from '../grupos-admin/sesiones-grupo/sesiones-grupo.component';
import { GrupoVistaComponent } from './grupo-vista/grupo-vista.component';
import { PanelLayoutService } from '../../core/services/panel-layout.service';
import { estadoProceso } from '../../core/utils/estados-proceso';
import { resolveCategoryMeta, CategoryMeta } from '../../shared/estandar-categories';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';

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

/** El candidato ya terminó todo el proceso. */
const TERMINADOS = ['CIERRE', 'AUN_NO_COMPETENTE', 'CANCELADO'];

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
  imports: [PaginadorComponent, EstadoComponent, CommonModule, ProcessWorkspaceComponent, SesionesGrupoComponent, GrupoVistaComponent],
  templateUrl: './evaluador-procesos.component.html',
  styleUrl: './evaluador-procesos.component.css',
})
export class EvaluadorProcesosComponent implements OnInit {
  readonly pag = paginar(() => this.gruposVisibles());
  /** Expediente abierto en la URL (?exp=) para restaurarlo al recargar. */
  private readonly panel = inject(PanelLayoutService);
  private readonly svc = inject(CertificationProcessService);
  private readonly evidencias = inject(EvidencesService);

  /** Grupo abierto en la vista de grupo (todo el curso, no una persona). */
  grupoAbierto = signal<string | null>(null);
  planes = signal<ReadonlyMap<string, PlanResumen>>(new Map());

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
    // Vista del grupo en la URL (?grupo=…): Ctrl+R vuelve a ella.
    const grupo = this.panel.param('grupo');
    if (grupo) this.grupoAbierto.set(grupo);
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

  nombre(p: CertificationProcess) { return p.participants?.full_name ?? p.folio; }

  verGrupo(g: GrupoAgregado) { if (g.groupId) this.abrirGrupo(g.groupId); }
  abrirGrupo(id: string) { this.selectedId.set(null); this.grupoAbierto.set(id); this.panel.fijarParams({ grupo: id }); }
  cerrarGrupo() { this.grupoAbierto.set(null); this.panel.fijarParams({ grupo: null, etapa: null }); this.load(); }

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
    // "Todos" muestra solo el trabajo vivo: quien ya terminó el proceso se ve en "Concluidos" o buscándolo.
    if (!q) return f !== 'todos' || !TERMINADOS.includes(p.status);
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
