import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { EvidenciaGrupoComponent } from '../../shared/evidencia-grupo/evidencia-grupo.component';
import { AuthService } from '../../core/services/auth.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';
import {
  CertificationProcessService, CertificationProcess, FormarGrupoResultItem, FormarGrupoRequest,
} from '../../core/services/certification-process.service';
import { FichaRegistroService } from '../../core/services/ficha-registro.service';
import { SolicitudesService, FichaDisponible } from '../../core/services/solicitudes.service';
import { CoursesService, Group, MODALIDADES_GRUPO, ModalidadGrupo, Convocatoria } from '../../core/services/courses.service';
import { dividir, nombreDeGrupo, repartirEvaluadores, leerCsv } from './dividir';
import { QualifiedEvaluator } from '../../core/services/certifications.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { PanelLayoutService } from '../../core/services/panel-layout.service';
import { estadoProceso } from '../../core/utils/estados-proceso';
import { ParticipantesGrupoComponent, DestinoMover } from './participantes-grupo/participantes-grupo.component';
import { AvanceGrupoComponent } from './avance-grupo/avance-grupo.component';
import { SesionesGrupoComponent } from './sesiones-grupo/sesiones-grupo.component';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';

/** Estándar con al menos una ficha validada — opción para iniciar "Formar Grupo". */
interface EstandarOpcion { id: string; codigo: string; nombre: string }

/**
 * Un grupo en la lista: la fila real de `groups` con sus expedientes. Los
 * expedientes que aún no tienen grupo (antes de correr la migración) se
 * juntan por estándar + evaluador bajo "Sin grupo asignado".
 */
export interface GrupoVista {
  key: string;
  grupo: Group | null;
  nombre: string;
  estandarId: string;
  estandarCodigo: string;
  estandarNombre: string;
  evaluadorNombre: string;
  evaluadorEmail: string;
  procesos: CertificationProcess[];
  /** Expedientes que cuentan para el cupo (todo menos cancelados). */
  activos: number;
  /** Expedientes con certificado emitido. */
  cerrados: number;
}

interface FormGrupo {
  name: string;
  sede: string;
  modalidad: ModalidadGrupo | '';
  horario: string;
  start_date: string;
  end_date: string;
  capacity: number | null;
  visibilidad: 'propia' | 'integrantes';
  convocatoria_id: string;
  inscripcion_abierta: boolean;
  inscripcion_desde: string;
  inscripcion_hasta: string;
}

/** Un grupo por formar en "Dividir" o "Importar CSV". */
export interface PlanGrupo {
  nombre: string;
  /** Si el nombre del CSV coincide con un grupo abierto del estándar, se agregan a ese. */
  existenteId: string | null;
  /** Evaluador del grupo existente (no se puede cambiar). */
  evaluadorFijo: string | null;
  fichas: FichaDisponible[];
}

type Destino = 'nuevo' | 'existente' | 'dividir' | 'csv';

const FORM_VACIO: FormGrupo = {
  name: '', sede: '', modalidad: 'presencial', horario: '', start_date: '', end_date: '', capacity: null, visibilidad: 'propia', convocatoria_id: '',
  inscripcion_abierta: false, inscripcion_desde: '', inscripcion_hasta: '',
};

/** Fecha 'YYYY-MM-DD' a texto corto, sin el corrimiento de zona horaria de new Date(iso). */
function fechaCorta(f: string | null | undefined): string {
  if (!f) return '';
  const [a, m, d] = f.slice(0, 10).split('-').map(Number);
  return new Date(a, m - 1, d).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * "Grupos" — cada grupo es una fila real de `groups` (nombre, sede,
 * modalidad, horario, fechas, cupo y evaluador) con sus expedientes. Desde
 * aquí se forman grupos nuevos a partir de fichas validadas, se agregan
 * candidatos a un grupo existente, y se entra al espacio de cada grupo
 * (Participantes y Ajustes).
 */
import { GrupoVistaComponent } from '../evaluador-procesos/grupo-vista/grupo-vista.component';
@Component({
  selector: 'app-grupos-admin',
  standalone: true,
  imports: [PaginadorComponent, EstadoComponent, CommonModule, FormsModule, ProcessWorkspaceComponent, ParticipantesGrupoComponent, AvanceGrupoComponent, SesionesGrupoComponent, EvidenciaGrupoComponent, GrupoVistaComponent],
  templateUrl: './grupos-admin.component.html',
  styleUrl: './grupos-admin.component.css',
})
export class GruposAdminComponent implements OnInit {
  readonly pag = paginar(() => this.filteredGrupos());
  /** Expediente abierto en la URL (?exp=) para restaurarlo al recargar. */
  private readonly panel = inject(PanelLayoutService);
  private readonly processSvc = inject(CertificationProcessService);
  private readonly fichaSvc = inject(FichaRegistroService);
  private readonly solicitudesSvc = inject(SolicitudesService);
  private readonly coursesSvc = inject(CoursesService);
  private readonly confirmSvc = inject(ConfirmDialogService);

  readonly modalidades = MODALIDADES_GRUPO;
  readonly fecha = fechaCorta;

  loading = signal(true);
  loadError = signal('');
  procesos = signal<CertificationProcess[]>([]);
  gruposDb = signal<Group[]>([]);
  search = signal('');
  verArchivados = signal(false);
  openProcessId = signal<string | null>(null);
  /** Vista de todo el grupo (etapas abiertas, plan), abierta desde un expediente. */
  grupoVistaId = signal<string | null>(null);
  cancellingId = signal<string | null>(null);
  deletingKey = signal<string | null>(null);
  actionFeedback = signal('');
  /** Vacío si aún no se corre la migración de convocatorias. */
  convocatorias = signal<Convocatoria[]>([]);
  filtroConvocatoria = signal('');

  async ngOnInit() {
    const exp = this.panel.expedienteEnUrl();
    if (exp) { this.openProcessId.set(exp); }
    const grupo = this.panel.param('grupo');
    if (grupo) this.grupoVistaId.set(grupo);
    await this.load();
  }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      const [procesos, grupos, convocatorias] = await Promise.all([
        this.processSvc.listAll(), this.coursesSvc.getGroups(), this.coursesSvc.getConvocatorias(),
      ]);
      this.procesos.set(procesos);
      // Los grupos de capacitación se llevan en la pestaña Capacitación.
      this.gruposDb.set(grupos.filter(g => g.courses?.tipo !== 'capacitacion'));
      this.convocatorias.set(convocatorias);
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    }
    this.loading.set(false);
  }

  statusLabel(s: string): string {
    return estadoProceso(s);
  }

  grupos = computed<GrupoVista[]>(() => {
    const map = new Map<string, GrupoVista>();
    for (const g of this.gruposDb()) {
      map.set(g.id, {
        key: g.id, grupo: g, nombre: g.name,
        estandarId: g.courses?.estandar_id ?? '',
        estandarCodigo: g.courses?.code ?? '', estandarNombre: g.courses?.name ?? '',
        evaluadorNombre: g.users?.full_name ?? 'Sin evaluador', evaluadorEmail: '',
        procesos: [], activos: 0, cerrados: 0,
      });
    }
    for (const p of this.procesos()) {
      const key = p.group_id && map.has(p.group_id) ? p.group_id : `sin:${p.estandar_id}:${p.evaluator_id}`;
      let v = map.get(key);
      if (!v) {
        v = {
          key, grupo: null, nombre: 'Sin grupo asignado', estandarId: p.estandar_id,
          estandarCodigo: '', estandarNombre: '', evaluadorNombre: p.users?.full_name ?? '—', evaluadorEmail: '',
          procesos: [], activos: 0, cerrados: 0,
        };
        map.set(key, v);
      }
      // El estándar y el correo del evaluador salen mejor del expediente que del curso.
      if (p.estandares) { v.estandarCodigo = p.estandares.codigo; v.estandarNombre = p.estandares.nombre; }
      if (p.users?.email) v.evaluadorEmail = p.users.email;
      v.estandarId ||= p.estandar_id;
      v.procesos.push(p);
      if (p.status !== 'CANCELADO') v.activos++;
      if (p.status === 'CIERRE') v.cerrados++;
    }
    return Array.from(map.values());
  });

  filteredGrupos = computed(() => {
    const q = this.search().trim().toLowerCase();
    const archivados = this.verArchivados();
    return this.grupos()
      .filter(g => archivados ? !!g.grupo?.archivado_at : !g.grupo?.archivado_at)
      .filter(g => !this.filtroConvocatoria() || g.grupo?.convocatoria_id === this.filtroConvocatoria())
      .filter(g => !q
        || g.nombre.toLowerCase().includes(q)
        || g.estandarCodigo.toLowerCase().includes(q)
        || g.estandarNombre.toLowerCase().includes(q)
        || g.evaluadorNombre.toLowerCase().includes(q)
        || (g.grupo?.sede ?? '').toLowerCase().includes(q)
        || g.procesos.some(p => (p.participants?.full_name ?? '').toLowerCase().includes(q)))
      .sort((a, b) => b.activos - a.activos || a.nombre.localeCompare(b.nombre));
  });

  totalArchivados = computed(() => this.grupos().filter(g => g.grupo?.archivado_at).length);

  convocatoriaDe(id: string | null | undefined): string {
    return id ? this.convocatorias().find(c => c.id === id)?.nombre ?? '' : '';
  }

  // Alta rápida de convocatoria desde Ajustes o el asistente.
  nuevaConvocatoria = signal('');
  creandoConvocatoria = signal(false);
  convocatoriaFeedback = signal('');

  async crearConvocatoria(para: 'ajustes' | 'asistente') {
    const nombre = this.nuevaConvocatoria().trim();
    if (nombre.length < 3) { this.convocatoriaFeedback.set('El nombre debe tener al menos 3 caracteres.'); return; }
    this.creandoConvocatoria.set(true);
    const res = await this.coursesSvc.createConvocatoria({ nombre });
    this.creandoConvocatoria.set(false);
    if (!res.ok || !res.data) { this.convocatoriaFeedback.set(res.error ?? 'No se pudo crear la convocatoria.'); return; }
    this.convocatorias.update(l => [res.data!, ...l]);
    this.nuevaConvocatoria.set('');
    this.convocatoriaFeedback.set('');
    if (para === 'ajustes') this.setForm('convocatoria_id', res.data.id);
    else this.setNuevo('convocatoria_id', res.data.id);
  }

  modalidadLabel(m: string | null | undefined): string {
    return this.modalidades.find(x => x.id === m)?.etiqueta ?? '';
  }

  /** Porcentaje del cupo ocupado (0 si el grupo no tiene cupo). */
  ocupacion(g: GrupoVista): number {
    const cap = g.grupo?.capacity;
    return cap ? Math.min(100, Math.round((g.activos / cap) * 100)) : 0;
  }

  // ─── Espacio del grupo ────────────────────────────────────────────────

  abiertoKey = signal<string | null>(null);
  tab = signal<'participantes' | 'avance' | 'sesiones' | 'evidencia' | 'ajustes'>('participantes');
  /** La evidencia de la evaluación la ve el Admin (el super admin no). */
  readonly veEvidencia = inject(AuthService).userRole() === 'ADMIN';
  abierto = computed(() => this.grupos().find(g => g.key === this.abiertoKey()) ?? null);
  form = signal<FormGrupo>({ ...FORM_VACIO });

  /** Grupos del mismo estándar (no archivados) a los que se puede mover a alguien del grupo abierto. */
  destinosMover = computed<DestinoMover[]>(() => {
    const actual = this.abierto();
    if (!actual?.grupo) return [];
    return this.grupos()
      .filter(g => g.grupo && g.key !== actual.key && !g.grupo.archivado_at && g.estandarId === actual.estandarId)
      .map(g => ({
        id: g.grupo!.id, nombre: g.nombre, evaluador: g.evaluadorNombre,
        libres: g.grupo!.capacity ? Math.max(0, g.grupo!.capacity - g.activos) : null,
      }));
  });
  guardando = signal(false);
  ajustesFeedback = signal('');

  abrirGrupo(g: GrupoVista) {
    this.abiertoKey.set(g.key);
    this.tab.set('participantes');
    this.actionFeedback.set('');
    this.ajustesFeedback.set('');
    if (g.grupo) {
      const x = g.grupo;
      this.form.set({
        name: x.name, sede: x.sede ?? '', modalidad: x.modalidad ?? '', horario: x.horario ?? '',
        start_date: x.start_date?.slice(0, 10) ?? '', end_date: x.end_date?.slice(0, 10) ?? '',
        capacity: x.capacity, visibilidad: x.visibilidad ?? 'propia', convocatoria_id: x.convocatoria_id ?? '',
        inscripcion_abierta: !!x.inscripcion_abierta,
        inscripcion_desde: x.inscripcion_desde?.slice(0, 10) ?? '', inscripcion_hasta: x.inscripcion_hasta?.slice(0, 10) ?? '',
      });
      this.codigoGrupo.set(x.clave_inscripcion ?? '');
    }
  }

  cerrarGrupo() { this.abiertoKey.set(null); }

  setForm<K extends keyof FormGrupo>(campo: K, valor: FormGrupo[K]) {
    this.form.update(f => ({ ...f, [campo]: valor }));
  }

  async guardarAjustes() {
    const g = this.abierto()?.grupo;
    if (!g) return;
    const f = this.form();
    if (f.name.trim().length < 3) { this.ajustesFeedback.set('El nombre debe tener al menos 3 caracteres.'); return; }
    if (f.start_date && f.end_date && f.end_date < f.start_date) { this.ajustesFeedback.set('La fecha de fin es anterior a la de inicio.'); return; }
    if (f.inscripcion_desde && f.inscripcion_hasta && f.inscripcion_hasta < f.inscripcion_desde) { this.ajustesFeedback.set('La inscripción cierra antes de abrir.'); return; }
    if (f.inscripcion_abierta && !this.codigoGrupo()) { this.ajustesFeedback.set('Genera el código del grupo antes de abrir la inscripción.'); return; }
    this.guardando.set(true);
    const res = await this.coursesSvc.updateGroupChecked(g.id, {
      // Si alguien guardó después de abrir el formulario, el servidor responde 409 en vez de pisarlo.
      ...(g.updated_at ? { version: g.updated_at } : {}),
      name: f.name.trim(),
      sede: f.sede.trim() || null,
      modalidad: f.modalidad || null,
      horario: f.horario.trim() || null,
      start_date: f.start_date || null,
      end_date: f.end_date || null,
      capacity: f.capacity || null,
      visibilidad: f.visibilidad,
      // Solo si cambió: así guardar no depende de la migración de convocatorias.
      ...(f.convocatoria_id !== (g.convocatoria_id ?? '') ? { convocatoria_id: f.convocatoria_id || null } : {}),
      // Igual: solo lo que cambió, para no depender de la migración del código de grupo.
      ...(f.inscripcion_abierta !== !!g.inscripcion_abierta ? { inscripcion_abierta: f.inscripcion_abierta } : {}),
      ...(f.inscripcion_desde !== (g.inscripcion_desde?.slice(0, 10) ?? '') ? { inscripcion_desde: f.inscripcion_desde ? f.inscripcion_desde + 'T00:00:00' : null } : {}),
      ...(f.inscripcion_hasta !== (g.inscripcion_hasta?.slice(0, 10) ?? '') ? { inscripcion_hasta: f.inscripcion_hasta ? f.inscripcion_hasta + 'T23:59:59' : null } : {}),
    });
    this.guardando.set(false);
    if (!res.ok) { this.ajustesFeedback.set(res.error ?? 'No se pudieron guardar los cambios.'); return; }
    this.ajustesFeedback.set('✅ Cambios guardados.');
    await this.load();
  }

  /** Código para unirse al grupo (solo lo ve la administración). */
  codigoGrupo = signal('');
  generandoCodigo = signal(false);

  async generarCodigo() {
    const g = this.abierto()?.grupo;
    if (!g) return;
    if (this.codigoGrupo()) {
      const ok = await this.confirmSvc.ask({
        title: 'Cambiar el código', message: '¿Generar un código nuevo para este grupo?',
        detail: 'El código anterior deja de servir. Quienes ya se unieron no se ven afectados.', confirmText: 'Sí, cambiarlo',
      });
      if (!ok) return;
    }
    this.generandoCodigo.set(true);
    const r = await this.coursesSvc.generarCodigo(g.id);
    this.generandoCodigo.set(false);
    if (!r.ok || !r.codigo) { this.ajustesFeedback.set(r.error ?? 'No se pudo generar el código.'); return; }
    this.codigoGrupo.set(r.codigo);
    // QA-0098: generar el código cambia la versión del grupo; sin esto "Guardar" daba un 409 falso.
    if (r.version) g.updated_at = r.version;
    this.ajustesFeedback.set('Código listo. Marca "Recibir inscripciones con código" y guarda.');
  }

  async copiarCodigo() {
    try { await navigator.clipboard.writeText(this.codigoGrupo()); this.ajustesFeedback.set('Código copiado.'); }
    catch { this.ajustesFeedback.set('No se pudo copiar; selecciónalo y cópialo a mano.'); }
  }

  async alternarArchivo(g: GrupoVista) {
    if (!g.grupo) return;
    const archivar = !g.grupo.archivado_at;
    if (archivar) {
      const ok = await this.confirmSvc.ask({
        title: 'Archivar grupo',
        message: `¿Archivar "${g.nombre}"?`,
        detail: 'Deja de aparecer para formar grupos o agregar candidatos. Los expedientes no cambian y puedes desarchivarlo cuando quieras.',
        confirmText: 'Sí, archivar',
      });
      if (!ok) return;
    }
    const res = await this.coursesSvc.archiveGroup(g.grupo.id, archivar);
    if (!res.ok) { this.ajustesFeedback.set(res.error ?? 'No se pudo cambiar el grupo.'); return; }
    this.ajustesFeedback.set(archivar ? 'Grupo archivado.' : 'Grupo desarchivado.');
    await this.load();
  }

  /** Abre "Formar Grupo" con el estándar y el grupo ya elegidos. */
  agregarCandidatos(g: GrupoVista) {
    if (!g.grupo) return;
    this.openFormarGrupo({ estandarId: g.estandarId, groupId: g.grupo.id });
  }

  /** Desde la matriz de avance: abre el expediente directo en esa etapa. */
  abrirEnEtapa(e: { processId: string; etapa: string }) {
    this.panel.fijarParams({ exp: e.processId, etapa: e.etapa });
    this.openProcessId.set(e.processId);
  }

  openProceso(p: CertificationProcess) {
    this.openProcessId.set(p.id);
  }

  abrirVistaGrupo(id: string) { this.openProcessId.set(null); this.grupoVistaId.set(id); this.panel.fijarParams({ grupo: id }); }
  cerrarVistaGrupo() { this.grupoVistaId.set(null); this.panel.fijarParams({ grupo: null, etapa: null }); this.load(); }

  onProcessWorkspaceClosed() {
    this.openProcessId.set(null);
    this.load();
  }

  /** Un proceso ya cerrado (certificado emitido) o ya cancelado no puede volver a cancelarse. */
  canCancel(p: CertificationProcess): boolean {
    return p.status !== 'CIERRE' && p.status !== 'CANCELADO';
  }

  async cancelCandidato(p: CertificationProcess) {
    const nombre = p.participants?.full_name ?? 'este candidato';
    const ok1 = await this.confirmSvc.ask({
      title: 'Cancelar candidato del grupo',
      message: `¿Cancelar el proceso de ${nombre} en este grupo?`,
      detail: 'Se libera la solicitud de este candidato para este estándar, así podrá volver a formarse un grupo para él más adelante. Esta acción no se puede deshacer.',
      confirmText: 'Sí, cancelar',
    });
    if (!ok1) return;

    this.cancellingId.set(p.id);
    const res = await this.processSvc.cancelProcess(p.id);
    this.cancellingId.set(null);
    if (res.ok) await this.load();
  }

  async cancelGrupo(g: GrupoVista) {
    const cancelables = g.procesos.filter(p => this.canCancel(p));
    if (!cancelables.length) return;

    const ok1 = await this.confirmSvc.ask({
      title: 'Cancelar grupo completo',
      message: `¿Cancelar el grupo completo (${cancelables.length} candidato(s))?`,
      detail: 'Se libera la solicitud de cada candidato para este estándar. Esta acción no se puede deshacer.',
      confirmText: 'Sí, cancelar grupo',
    });
    if (!ok1) return;

    for (const p of cancelables) {
      this.cancellingId.set(p.id);
      await this.processSvc.cancelProcess(p.id);
    }
    this.cancellingId.set(null);
    await this.load();
  }

  /** Se puede eliminar un grupo vacío o con todos sus candidatos cancelados. */
  isFullyCancelled(g: GrupoVista): boolean {
    return g.procesos.every(p => p.status === 'CANCELADO');
  }

  async deleteGrupo(g: GrupoVista) {
    const vacio = g.procesos.length === 0;
    const ok1 = await this.confirmSvc.ask({
      title: 'Eliminar grupo',
      message: vacio
        ? `¿Eliminar el grupo "${g.nombre}"?`
        : `¿Eliminar definitivamente este grupo (${g.procesos.length} candidato(s) cancelado(s))?`,
      detail: vacio ? 'El grupo no tiene candidatos. Esta acción no se puede deshacer.' : 'Se borra el historial de estos procesos. Esta acción no se puede deshacer.',
      confirmText: 'Sí, eliminar',
    });
    if (!ok1) return;

    this.deletingKey.set(g.key);
    const res = vacio && g.grupo
      ? await this.coursesSvc.deleteGroupChecked(g.grupo.id)
      : await this.processSvc.deleteCancelledGroup(g.procesos.map(p => p.id), g.grupo?.id);
    this.deletingKey.set(null);
    if (res.ok) {
      if (this.abiertoKey() === g.key) this.abiertoKey.set(null);
      await this.load();
    } else {
      this.actionFeedback.set(res.error ?? 'No se pudo eliminar el grupo.');
    }
  }

  // ─── Formar Grupo ──────────────────────────────────────────────────────
  // Del catálogo de fichas ya validadas se elige un estándar, los
  // candidatos, el evaluador y el grupo: uno nuevo (nombre, sede, fechas,
  // cupo…) o uno existente del mismo estándar. El "curso" no se le pide al
  // admin: es uno por estándar, se reutiliza o se crea la primera vez.

  showFormarGrupo = signal(false);
  formarGrupoEstandarId = signal('');
  estandaresDisponibles = signal<EstandarOpcion[]>([]);
  loadingEstandares = signal(false);
  loadingDisponibles = signal(false);
  fichasDisponibles = signal<FichaDisponible[]>([]);
  selectedFichaIds = signal<Set<string>>(new Set());

  /** Curso ya existente para el estándar elegido (oculto en la UI); vacío si aún no existe y se creará al enviar. */
  private resolvedCourseId = signal('');
  /** Grupo que se pidió al abrir desde "Agregar candidatos". */
  private presetGroupId = '';

  destino = signal<Destino>('nuevo');
  grupoExistenteId = signal('');
  nuevoGrupo = signal<FormGrupo>({ ...FORM_VACIO });

  /** Grupos abiertos del estándar elegido, para "Agregar a un grupo existente". */
  gruposDelEstandar = computed(() => this.grupos().filter(g =>
    g.grupo && !g.grupo.archivado_at && g.estandarId === this.formarGrupoEstandarId()));

  grupoExistente = computed(() => this.gruposDelEstandar().find(g => g.key === this.grupoExistenteId()) ?? null);

  /** Código del estándar elegido (base del nombre automático de los grupos). */
  private codigoEstandarElegido = computed(() =>
    this.estandaresDisponibles().find(e => e.id === this.formarGrupoEstandarId())?.codigo ?? 'Grupo');

  /**
   * Siguiente consecutivo libre para los grupos del estándar: se revisan TODOS
   * sus grupos (incluso archivados) para no repetir un nombre, p. ej. si ya
   * existen EC0019-1 y EC0019-2 el siguiente es EC0019-3.
   */
  private siguienteNumeroGrupo = computed(() => {
    const codigo = this.codigoEstandarElegido();
    const prefijo = `${codigo}-`.toLowerCase();
    const propios = this.grupos().filter(g => g.grupo && g.estandarId === this.formarGrupoEstandarId());
    const numeros = propios.map(g => {
      const nombre = g.nombre.trim().toLowerCase();
      const resto = nombre.startsWith(prefijo) ? nombre.slice(prefijo.length) : '';
      return /^\d+$/.test(resto) ? Number(resto) : 0;
    });
    return Math.max(propios.length, ...numeros, 0) + 1;
  });

  /** Nombre que se le asigna automáticamente al i-ésimo grupo nuevo. */
  nombreAutomatico(i = 0): string {
    return `${this.codigoEstandarElegido()}-${this.siguienteNumeroGrupo() + i}`;
  }

  /** El grupo existente ya tiene evaluador: los candidatos nuevos van con él. */
  evaluadorFijo = computed(() => this.destino() === 'existente' ? (this.grupoExistente()?.grupo?.evaluator_id ?? '') : '');

  /** Lugares libres del grupo existente elegido (null = sin cupo definido). */
  lugaresLibres = computed(() => {
    const g = this.grupoExistente();
    const cap = g?.grupo?.capacity;
    return g && cap ? Math.max(0, cap - g.activos) : null;
  });

  // ─── Dividir en varios grupos (Moodle: autogroup) ───
  divModo = signal<'grupos' | 'miembros'>('miembros');
  divValor = signal(25);
  divPatron = signal('Grupo #');
  divEvitarPequeno = signal(true);
  divOrden = signal<'alfabetico' | 'aleatorio'>('alfabetico');
  divSemilla = signal(Date.now() % 100_000);
  /** Evaluador elegido a mano por grupo (índice → id); el resto se reparte por carga. */
  evaluadoresElegidos = signal<ReadonlyMap<number, string>>(new Map());

  // ─── Importar CSV (columnas grupo y correo) ───
  csvNombre = signal('');
  csvFilas = signal<string[][]>([]);

  private planDividir = computed<PlanGrupo[]>(() => {
    const elegidas = this.fichasDisponibles().filter(f => this.selectedFichaIds().has(f.id));
    return dividir(elegidas, f => f.users?.full_name ?? '', {
      modo: this.divModo(), valor: this.divValor(), evitarPequeno: this.divEvitarPequeno(),
      orden: this.divOrden(), semilla: this.divSemilla(),
    }).map((fichas, i) => ({ nombre: this.nombreAutomatico(i), existenteId: null, evaluadorFijo: null, fichas }));
  });

  /** Encabezado del CSV: columnas de grupo y correo (o el motivo por el que no sirve). */
  private csvColumnas = computed(() => {
    const [enc] = this.csvFilas();
    if (!enc) return null;
    const norm = enc.map(c => c.toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''));
    const grupo = norm.findIndex(c => c === 'grupo');
    const correo = norm.findIndex(c => c === 'correo' || c === 'email' || c === 'correo electronico');
    return grupo < 0 || correo < 0 ? null : { grupo, correo };
  });

  csvResultado = computed<{ plan: PlanGrupo[]; errores: string[] }>(() => {
    const filas = this.csvFilas();
    if (!filas.length) return { plan: [], errores: [] };
    const cols = this.csvColumnas();
    if (!cols) return { plan: [], errores: ['El archivo debe tener las columnas «grupo» y «correo» en la primera fila.'] };
    const porCorreo = new Map(this.fichasDisponibles().map(f => [(f.users?.email ?? '').toLowerCase(), f]));
    const existentes = new Map(this.gruposDelEstandar().map(g => [g.nombre.trim().toLowerCase(), g]));
    const plan = new Map<string, PlanGrupo>();
    const usados = new Set<string>();
    const errores: string[] = [];
    filas.slice(1).forEach((fila, i) => {
      const nombre = (fila[cols.grupo] ?? '').trim();
      const correo = (fila[cols.correo] ?? '').trim().toLowerCase();
      const linea = `Fila ${i + 2}`;
      if (!nombre || !correo) { errores.push(`${linea}: falta el grupo o el correo.`); return; }
      const ficha = porCorreo.get(correo);
      if (!ficha) { errores.push(`${linea}: ${correo} no tiene una ficha validada disponible para este estándar.`); return; }
      if (usados.has(ficha.id)) { errores.push(`${linea}: ${correo} está repetido.`); return; }
      usados.add(ficha.id);
      const clave = nombre.toLowerCase();
      if (!plan.has(clave)) {
        const ex = existentes.get(clave);
        plan.set(clave, { nombre: ex?.nombre ?? nombre, existenteId: ex?.grupo?.id ?? null, evaluadorFijo: ex?.grupo?.evaluator_id ?? null, fichas: [] });
      }
      plan.get(clave)!.fichas.push(ficha);
    });
    return { plan: [...plan.values()], errores };
  });

  /** Grupos por formar en el modo actual (dividir o CSV). */
  plan = computed<PlanGrupo[]>(() =>
    this.destino() === 'dividir' ? this.planDividir() : this.destino() === 'csv' ? this.csvResultado().plan : []);

  /** Evaluador sugerido por grupo: el de menos carga, sumando lo que se le va asignando. */
  private evaluadoresSugeridos = computed(() => repartirEvaluadores(
    this.plan().map(g => g.fichas.length),
    this.qualifiedEvaluators().map(e => ({ id: e.evaluator_id, activos: e.activos ?? 0 }))));

  evaluadorDelPlan(i: number): string {
    const g = this.plan()[i];
    return g?.evaluadorFijo ?? this.evaluadoresElegidos().get(i) ?? this.evaluadoresSugeridos()[i] ?? '';
  }

  elegirEvaluadorDelPlan(i: number, id: string) {
    this.evaluadoresElegidos.update(m => new Map(m).set(i, id));
  }

  nombreEvaluador(id: string | null): string {
    return this.qualifiedEvaluators().find(e => e.evaluator_id === id)?.full_name ?? 'Evaluador del grupo';
  }

  /** El nombre ya lo usa otro grupo del estándar (solo al dividir: en CSV significa "agregar a ese"). */
  nombreRepetido(nombre: string): boolean {
    const n = nombre.trim().toLowerCase();
    return this.destino() === 'dividir' && this.gruposDelEstandar().some(g => g.nombre.trim().toLowerCase() === n);
  }

  /** Cualquier cambio en cómo dividir deshace las elecciones de evaluador a mano. */
  setDiv<T>(sig: { set: (v: T) => void }, v: T) {
    sig.set(v);
    this.evaluadoresElegidos.set(new Map());
  }

  barajar() { this.setDiv(this.divSemilla, Math.floor(Math.random() * 100_000)); }

  async leerArchivoCsv(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    this.evaluadoresElegidos.set(new Map());
    if (!archivo) { this.csvFilas.set([]); this.csvNombre.set(''); return; }
    if (archivo.size > 1_000_000) { this.formarGrupoFeedback.set('El archivo es muy grande (máximo 1 MB).'); input.value = ''; return; }
    this.csvNombre.set(archivo.name);
    this.csvFilas.set(leerCsv(await archivo.text()));
  }

  /** Plantilla con los candidatos disponibles para llenar la columna "grupo". */
  descargarPlantilla() {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lineas = ['grupo,correo,nombre', ...this.fichasDisponibles().map(f => ['', f.users?.email ?? '', f.users?.full_name ?? ''].map(esc).join(','))];
    const url = URL.createObjectURL(new Blob(['\uFEFF' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla-grupos.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  qualifiedEvaluators = signal<QualifiedEvaluator[]>([]);
  /** La acreditación vence en los próximos 60 días: el proceso podría quedarse a medias. */
  venceAntes(fecha: string | null): boolean {
    if (!fecha) return false;
    const dias = (new Date(fecha).getTime() - Date.now()) / 86_400_000;
    return dias >= 0 && dias <= 60;
  }
  chosenEvaluatorId = signal('');
  evaluatorsLoading = signal(false);

  formingGroup = signal(false);
  formarGrupoFeedback = signal('');
  formarGrupoResults = signal<FormarGrupoResultItem[] | null>(null);

  async openFormarGrupo(preset?: { estandarId: string; groupId: string }) {
    this.showFormarGrupo.set(true);
    this.formarGrupoEstandarId.set('');
    this.fichasDisponibles.set([]);
    this.selectedFichaIds.set(new Set());
    this.presetGroupId = preset?.groupId ?? '';
    this.resetFormarGrupoForm();

    this.loadingEstandares.set(true);
    const fichas = await this.fichaSvc.listAll().catch(() => []);
    const map = new Map<string, EstandarOpcion>();
    for (const f of fichas) {
      if (f.status === 'validada' && !map.has(f.estandar_id)) {
        map.set(f.estandar_id, { id: f.estandar_id, codigo: f.estandar_codigo, nombre: f.estandar_nombre });
      }
    }
    this.estandaresDisponibles.set(Array.from(map.values()));
    this.loadingEstandares.set(false);

    if (preset && map.has(preset.estandarId)) await this.onFormarGrupoEstandarChange(preset.estandarId);
  }

  closeFormarGrupo() {
    this.showFormarGrupo.set(false);
  }

  private resetFormarGrupoForm() {
    this.resolvedCourseId.set(''); this.chosenEvaluatorId.set('');
    this.qualifiedEvaluators.set([]);
    this.destino.set('nuevo'); this.grupoExistenteId.set('');
    this.nuevoGrupo.set({ ...FORM_VACIO });
    this.evaluadoresElegidos.set(new Map());
    this.csvFilas.set([]); this.csvNombre.set('');
    this.formarGrupoFeedback.set(''); this.formarGrupoResults.set(null);
  }

  /** Último nombre sugerido: si el admin ya escribió otro, cambiar de estándar no se lo borra. */
  private nombreSugerido = '';

  async onFormarGrupoEstandarChange(estandarId: string) {
    // El nombre se captura antes que el estándar: se conservan el nombre escrito y el modo elegido.
    const nombre = this.nuevoGrupo().name;
    const modo = this.destino();
    this.formarGrupoEstandarId.set(estandarId);
    this.resetFormarGrupoForm();
    this.destino.set(modo);
    if (!estandarId) { this.setNuevo('name', nombre); return; }

    // El nombre del grupo se genera solo: código del estándar + consecutivo libre.
    this.setNuevo('name', this.nombreAutomatico());

    this.loadingDisponibles.set(true);
    const [disponibles, courses] = await Promise.all([
      this.solicitudesSvc.getFichasDisponibles(estandarId),
      this.coursesSvc.getCourses(),
    ]);
    this.fichasDisponibles.set(disponibles);
    // Por defecto se seleccionan los candidatos nuevos; una reevaluación se elige a propósito.
    this.selectedFichaIds.set(new Set(disponibles.filter(f => !f.reevaluacion).map(f => f.id)));

    // El curso de este estándar ya existe si se formó un grupo antes para
    // él — se reutiliza en silencio.
    const existingCourse = courses.find(c => c.estandar_id === estandarId && c.tipo !== 'capacitacion');
    if (existingCourse) this.resolvedCourseId.set(existingCourse.id);
    this.loadingDisponibles.set(false);

    this.evaluatorsLoading.set(true);
    this.qualifiedEvaluators.set(await this.processSvc.getQualifiedEvaluators(estandarId));
    this.evaluatorsLoading.set(false);
    // Con un solo evaluador calificado no hay nada que elegir.
    if (!this.chosenEvaluatorId() && this.qualifiedEvaluators().length === 1) {
      this.chosenEvaluatorId.set(this.qualifiedEvaluators()[0].evaluator_id);
    }

    if (this.presetGroupId && this.gruposDelEstandar().some(g => g.key === this.presetGroupId)) {
      this.destino.set('existente');
      this.elegirGrupoExistente(this.presetGroupId);
    }
    this.presetGroupId = '';
  }

  setNuevo<K extends keyof FormGrupo>(campo: K, valor: FormGrupo[K]) {
    this.nuevoGrupo.update(f => ({ ...f, [campo]: valor }));
  }

  elegirDestino(d: Destino) {
    this.destino.set(d);
    this.formarGrupoFeedback.set('');
    if (d === 'existente' && !this.grupoExistenteId() && this.gruposDelEstandar().length === 1) {
      this.elegirGrupoExistente(this.gruposDelEstandar()[0].key);
    }
  }

  elegirGrupoExistente(id: string) {
    this.grupoExistenteId.set(id);
    const ev = this.grupoExistente()?.grupo?.evaluator_id;
    if (ev) this.chosenEvaluatorId.set(ev);
  }

  toggleFicha(id: string, checked: boolean) {
    this.selectedFichaIds.update(set => {
      const next = new Set(set);
      if (checked) next.add(id); else next.delete(id);
      return next;
    });
  }

  isFichaSelected(id: string): boolean {
    return this.selectedFichaIds().has(id);
  }

  /** Curso interno del estándar elegido: reutiliza el existente o crea uno nuevo la primera vez. */
  private async ensureCourseForEstandar(): Promise<{ ok: true; courseId: string } | { ok: false; error: string }> {
    const existing = this.resolvedCourseId();
    if (existing) return { ok: true, courseId: existing };

    const estandar = this.estandaresDisponibles().find(e => e.id === this.formarGrupoEstandarId());
    if (!estandar) return { ok: false, error: 'Selecciona un estándar.' };

    const res = await this.coursesSvc.createCourseChecked({
      name: `${estandar.codigo} — ${estandar.nombre}`,
      code: estandar.codigo,
      estandar_id: estandar.id,
    });
    if (!res.ok || !res.data) return { ok: false, error: res.error ?? 'No se pudo preparar el curso de este estándar.' };
    this.resolvedCourseId.set(res.data.id);
    return { ok: true, courseId: res.data.id };
  }

  /** Datos del grupo a enviar, o el motivo por el que aún no se puede formar. */
  private destinoParaEnviar(): { ok: true; datos: Pick<FormarGrupoRequest, 'group_id' | 'nuevo_grupo'> } | { ok: false; error: string } {
    const n = this.selectedFichaIds().size;
    if (this.destino() === 'existente') {
      if (!this.grupoExistente()) return { ok: false, error: 'Elige el grupo al que se agregan los candidatos.' };
      const libres = this.lugaresLibres();
      if (libres !== null && n > libres) {
        return { ok: false, error: libres ? `El grupo solo tiene lugar para ${libres} candidato(s) más.` : 'El grupo ya está completo.' };
      }
      return { ok: true, datos: { group_id: this.grupoExistenteId() } };
    }
    return {
      ok: true,
      datos: {
        nuevo_grupo: { name: this.nombreAutomatico() },
      },
    };
  }

  /** Datos comunes (sede, fechas, cupo…) para los grupos nuevos de "Dividir" o "CSV". */
  private datosComunes(nombre: string): NonNullable<FormarGrupoRequest['nuevo_grupo']> {
    return { name: nombre.trim() };
  }

  /** Motivo por el que el plan (dividir o CSV) aún no se puede crear; '' si está listo. */
  errorDelPlan = computed(() => {
    const plan = this.plan();
    if (!plan.length) return this.destino() === 'csv' ? 'Sube un CSV con candidatos de este estándar.' : 'Selecciona candidatos para dividir.';
    const nuevos = plan.filter(g => !g.existenteId);
    if (nuevos.some(g => g.nombre.trim().length < 3)) return 'Cada grupo necesita un nombre de al menos 3 caracteres.';
    if (new Set(plan.map(g => g.nombre.trim().toLowerCase())).size !== plan.length) return 'Hay dos grupos con el mismo nombre: cambia el patrón.';
    if (plan.some(g => this.nombreRepetido(g.nombre))) return 'Algún nombre ya lo usa otro grupo de este estándar: cambia el patrón.';
    if (plan.some((_, i) => !this.evaluadorDelPlan(i))) return 'Cada grupo necesita un evaluador calificado.';
    return '';
  });

  /** Crea los grupos del plan uno por uno; si uno falla, los demás siguen. */
  private async formarPlan(estandarId: string, courseId: string) {
    const plan = this.plan();
    const resultados: FormarGrupoResultItem[] = [];
    let creados = 0;
    for (const [i, g] of plan.entries()) {
      const res = await this.processSvc.formarGrupo({
        estandar_id: estandarId,
        ficha_ids: g.fichas.map(f => f.id),
        course_id: courseId,
        evaluator_id: this.evaluadorDelPlan(i),
        ...(g.existenteId ? { group_id: g.existenteId } : { nuevo_grupo: this.datosComunes(g.nombre) }),
      });
      if (res.ok && res.data) {
        resultados.push(...res.data);
        if (res.data.some(x => x.ok)) creados++;
      } else {
        resultados.push(...g.fichas.map(f => ({ ficha_id: f.id, ok: false, error: `${g.nombre}: ${res.error ?? 'no se pudo formar'}` })));
      }
    }
    return { resultados, creados };
  }

  /** El aviso queda al fondo del diálogo con scroll: se lleva a la vista. */
  private avisarFormarGrupo(msg: string) {
    this.formarGrupoFeedback.set(msg);
    setTimeout(() => document.querySelector('.fg-feedback--formar')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  async submitFormarGrupo() {
    const estandarId = this.formarGrupoEstandarId();
    const fichaIds = Array.from(this.selectedFichaIds());
    if (!estandarId || (fichaIds.length === 0 && this.destino() !== 'csv')) {
      this.avisarFormarGrupo('Selecciona al menos un candidato.');
      return;
    }
    if (this.destino() === 'dividir' || this.destino() === 'csv') { await this.submitPlan(estandarId); return; }
    if (!this.chosenEvaluatorId()) { this.avisarFormarGrupo('Selecciona un evaluador calificado.'); return; }
    const destino = this.destinoParaEnviar();
    if (!destino.ok) { this.avisarFormarGrupo(destino.error); return; }

    this.formingGroup.set(true);
    this.formarGrupoFeedback.set('');

    const courseRes = await this.ensureCourseForEstandar();
    if (!courseRes.ok) {
      this.formingGroup.set(false);
      this.formarGrupoFeedback.set(courseRes.error);
      return;
    }

    const res = await this.processSvc.formarGrupo({
      estandar_id: estandarId,
      ficha_ids: fichaIds,
      course_id: courseRes.courseId,
      evaluator_id: this.chosenEvaluatorId(),
      ...destino.datos,
    });
    this.formingGroup.set(false);

    if (!res.ok || !res.data) {
      this.formarGrupoFeedback.set(res.error ?? 'No se pudo formar el grupo.');
      return;
    }

    this.formarGrupoResults.set(res.data);
    const okIds = new Set(res.data.filter(r => r.ok).map(r => r.ficha_id));
    this.fichasDisponibles.update(list => list.filter(f => !okIds.has(f.id)));
    this.selectedFichaIds.update(set => {
      const next = new Set(set);
      okIds.forEach(id => next.delete(id));
      return next;
    });

    const okCount = res.data.filter(r => r.ok).length;
    if (okCount > 0) {
      const grupoId = res.data.find(r => r.ok)?.group_id;
      this.formarGrupoFeedback.set(`✅ ${okCount} de ${res.data.length} candidato(s) ${this.destino() === 'nuevo' ? 'en el grupo nuevo' : 'agregados al grupo'}.`);
      await this.load();
      // Lo que queda por formar va al mismo grupo, si se forma otra tanda.
      if (grupoId && this.destino() === 'nuevo') { this.destino.set('existente'); this.elegirGrupoExistente(grupoId); }
    }
  }

  private async submitPlan(estandarId: string) {
    const error = this.errorDelPlan();
    if (error) { this.formarGrupoFeedback.set(error); return; }
    const total = this.plan().length;
    const ok = await this.confirmSvc.ask({
      title: total === 1 ? 'Formar 1 grupo' : `Formar ${total} grupos`,
      message: `Se forman ${total} grupo(s) con ${this.plan().reduce((n, g) => n + g.fichas.length, 0)} candidato(s).`,
      detail: 'Cada evaluador recibe un aviso con sus candidatos nuevos.',
      confirmText: 'Sí, formar',
    });
    if (!ok) return;

    this.formingGroup.set(true);
    this.formarGrupoFeedback.set('');
    const courseRes = await this.ensureCourseForEstandar();
    if (!courseRes.ok) { this.formingGroup.set(false); this.formarGrupoFeedback.set(courseRes.error); return; }
    const { resultados, creados } = await this.formarPlan(estandarId, courseRes.courseId);
    this.formingGroup.set(false);

    this.formarGrupoResults.set(resultados);
    const okIds = new Set(resultados.filter(r => r.ok).map(r => r.ficha_id));
    this.fichasDisponibles.update(list => list.filter(f => !okIds.has(f.id)));
    this.selectedFichaIds.update(set => new Set([...set].filter(id => !okIds.has(id))));
    this.csvFilas.set([]); this.csvNombre.set('');
    this.evaluadoresElegidos.set(new Map());
    this.formarGrupoFeedback.set(`✅ ${okIds.size} de ${resultados.length} candidato(s) en ${creados} grupo(s).`);
    if (okIds.size) await this.load();
  }
}
