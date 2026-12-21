import { nombrePdf } from '../../core/utils/nombre-pdf';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import {
  CapacitacionService, CursoCapacitacion, DetalleCurso, GrupoCapacitacion, ItemCurso, ModalidadCurso,
  ParticipanteCapacitacion, SeccionCurso, TipoItem,
} from '../../core/services/capacitacion.service';
import { EstandaresService, Estandar } from '../../core/services/estandares.service';
import { PdfService } from '../../core/services/pdf.service';
import { AuthService } from '../../core/services/auth.service';
import { PdfPreviewDialogService } from '../../shared/pdf-preview-dialog/pdf-preview-dialog.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { SesionesGrupoComponent } from '../grupos-admin/sesiones-grupo/sesiones-grupo.component';
import { apiErrorMessage } from '../../core/utils/api-error';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';

export const TIPOS_ITEM: { id: TipoItem; etiqueta: string; icono: string }[] = [
  { id: 'texto', etiqueta: 'Texto', icono: '📝' },
  { id: 'enlace', etiqueta: 'Enlace', icono: '🔗' },
  { id: 'video', etiqueta: 'Video', icono: '🎬' },
  { id: 'archivo', etiqueta: 'Archivo', icono: '📄' },
];

interface FormItem {
  id: string | null; seccionId: string; tipo: TipoItem; titulo: string; texto: string; url: string; descripcion: string;
  requerido: boolean; disponible_desde: string; requiere_anterior: boolean;
}

const fecha = (f: string | null | undefined) => {
  if (!f) return '';
  const [a, m, d] = f.slice(0, 10).split('-').map(Number);
  return new Date(a, m - 1, d).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
};

/**
 * Capacitación (administración): cursos presenciales o en línea —nunca los
 * dos—, sus grupos, inscripción de candidatos, contenido en línea
 * (secciones y elementos con restricciones) y emisión de constancias.
 */
@Component({
  selector: 'app-capacitacion-admin',
  standalone: true,
  imports: [PaginadorComponent, EstadoComponent, SesionesGrupoComponent],
  templateUrl: './capacitacion-admin.component.html',
  styleUrl: './capacitacion-admin.component.css',
})
export class CapacitacionAdminComponent implements OnInit {
  readonly pagCursos = paginar(() => this.cursos());
  readonly pagParticipantes = paginar(() => this.participantes());
  private readonly svc = inject(CapacitacionService);
  private readonly estandaresSvc = inject(EstandaresService);
  private readonly pdf = inject(PdfService);
  private readonly auth = inject(AuthService);
  private readonly pdfPreview = inject(PdfPreviewDialogService);
  private readonly confirm = inject(ConfirmDialogService);

  readonly tiposItem = TIPOS_ITEM;
  readonly fecha = fecha;

  cursos = signal<CursoCapacitacion[]>([]);
  estandares = signal<Estandar[]>([]);
  cargando = signal(true);
  error = signal('');
  aviso = signal('');

  // ── Alta de curso ──
  mostrarAlta = signal(false);
  alta = signal({ name: '', code: '', estandar_id: '', modalidad: 'presencial' as ModalidadCurso, duration_hours: 8, asistencia_minima: 80, description: '' });
  guardando = signal(false);

  // ── Curso abierto ──
  detalle = signal<DetalleCurso | null>(null);
  tab = signal<'grupos' | 'contenido' | 'ajustes'>('grupos');
  ajustes = signal({ name: '', description: '', duration_hours: 1, asistencia_minima: 80, publicado: false });

  // ── Grupos ──
  mostrarAltaGrupo = signal(false);
  altaGrupo = signal({ name: '', sede: '', horario: '', start_date: '', end_date: '', capacity: null as number | null });
  grupoId = signal<string | null>(null);
  grupoTab = signal<'participantes' | 'sesiones'>('participantes');
  participantes = signal<ParticipanteCapacitacion[]>([]);
  cargandoParticipantes = signal(false);
  busqueda = signal('');
  encontrados = signal<{ id: string; full_name: string; email: string }[]>([]);
  resultadoLote = signal<{ titulo: string; ok: number; fallos: string[] } | null>(null);

  // ── Contenido ──
  nuevaSeccion = signal('');
  formItem = signal<FormItem | null>(null);

  esEnLinea = computed(() => this.detalle()?.curso.modalidad_curso === 'en_linea');
  grupo = computed<GrupoCapacitacion | null>(() => this.detalle()?.grupos.find(g => g.id === this.grupoId()) ?? null);

  async ngOnInit() {
    this.estandaresSvc.list().then(l => this.estandares.set(l), () => this.estandares.set([]));
    await this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try { this.cursos.set(await this.svc.cursos()); }
    catch (e) { this.error.set(apiErrorMessage(e)); }
    finally { this.cargando.set(false); }
  }

  modalidadLabel(m: ModalidadCurso | undefined) { return m === 'en_linea' ? 'En línea' : 'Presencial'; }

  setAlta<K extends keyof ReturnType<CapacitacionAdminComponent['alta']>>(k: K, v: ReturnType<CapacitacionAdminComponent['alta']>[K]) {
    this.alta.update(a => ({ ...a, [k]: v }));
  }

  /** Sugerencia de clave: código del estándar + "-CAP". */
  elegirEstandar(id: string) {
    const e = this.estandares().find(x => x.id === id);
    this.alta.update(a => ({ ...a, estandar_id: id, code: a.code || (e ? `${e.codigo}-CAP` : ''), name: a.name || (e ? `Capacitación ${e.codigo} — ${e.nombre}` : '') }));
  }

  async crearCurso() {
    const a = this.alta();
    if (a.name.trim().length < 3 || !a.code.trim() || !a.estandar_id) { this.aviso.set('Escribe el nombre, la clave y elige el estándar.'); return; }
    this.guardando.set(true);
    const r = await this.svc.crearCurso({
      name: a.name.trim(), code: a.code.trim(), estandar_id: a.estandar_id, modalidad: a.modalidad,
      duration_hours: a.duration_hours || 1, asistencia_minima: a.asistencia_minima, description: a.description.trim() || undefined,
    });
    this.guardando.set(false);
    if (!r.ok || !r.data) { this.aviso.set(r.error ?? 'No se pudo crear el curso.'); return; }
    this.mostrarAlta.set(false);
    this.aviso.set('✅ Curso creado.');
    await this.cargar();
    await this.abrir((r.data as CursoCapacitacion).id);
  }

  async abrir(id: string) {
    this.aviso.set('');
    this.grupoId.set(null);
    this.formItem.set(null);
    try {
      const d = await this.svc.detalle(id);
      this.detalle.set(d);
      this.ajustes.set({
        name: d.curso.name, description: d.curso.description ?? '', duration_hours: d.curso.duration_hours ?? 1,
        asistencia_minima: d.curso.asistencia_minima ?? 80, publicado: !!d.curso.publicado,
      });
    } catch (e) { this.aviso.set(apiErrorMessage(e)); }
  }

  private async recargarDetalle() {
    const d = this.detalle();
    if (!d) return;
    try { this.detalle.set(await this.svc.detalle(d.curso.id)); } catch (e) { this.aviso.set(apiErrorMessage(e)); }
  }

  cerrar() { this.detalle.set(null); this.tab.set('grupos'); void this.cargar(); }

  // ── Ajustes ──
  setAjuste<K extends keyof ReturnType<CapacitacionAdminComponent['ajustes']>>(k: K, v: ReturnType<CapacitacionAdminComponent['ajustes']>[K]) {
    this.ajustes.update(a => ({ ...a, [k]: v }));
  }

  async guardarAjustes() {
    const d = this.detalle();
    if (!d) return;
    const a = this.ajustes();
    if (a.name.trim().length < 3) { this.aviso.set('El nombre debe tener al menos 3 caracteres.'); return; }
    if (a.publicado && this.esEnLinea() && !d.secciones.some(s => s.items.some(i => i.requerido && i.visible))) {
      this.aviso.set('Agrega al menos un elemento requerido antes de publicar el curso.');
      return;
    }
    const r = await this.svc.editarCurso(d.curso.id, {
      name: a.name.trim(), description: a.description.trim() || null, duration_hours: a.duration_hours || 1,
      asistencia_minima: a.asistencia_minima, publicado: a.publicado,
    });
    this.aviso.set(r.ok ? '✅ Cambios guardados.' : (r.error ?? 'No se pudo guardar.'));
    if (r.ok) await this.recargarDetalle();
  }

  // ── Grupos ──
  setAltaGrupo<K extends keyof ReturnType<CapacitacionAdminComponent['altaGrupo']>>(k: K, v: ReturnType<CapacitacionAdminComponent['altaGrupo']>[K]) {
    this.altaGrupo.update(a => ({ ...a, [k]: v }));
  }

  async crearGrupo() {
    const d = this.detalle();
    const a = this.altaGrupo();
    if (!d) return;
    if (a.name.trim().length < 3) { this.aviso.set('Ponle un nombre al grupo (al menos 3 caracteres).'); return; }
    if (a.start_date && a.end_date && a.end_date < a.start_date) { this.aviso.set('La fecha de fin es anterior a la de inicio.'); return; }
    const r = await this.svc.crearGrupo(d.curso.id, {
      name: a.name.trim(), ...(a.sede.trim() && !this.esEnLinea() ? { sede: a.sede.trim() } : {}), ...(a.horario.trim() ? { horario: a.horario.trim() } : {}),
      ...(a.start_date ? { start_date: a.start_date } : {}), ...(a.end_date ? { end_date: a.end_date } : {}), ...(a.capacity ? { capacity: a.capacity } : {}),
    });
    if (!r.ok) { this.aviso.set(r.error ?? 'No se pudo crear el grupo.'); return; }
    this.mostrarAltaGrupo.set(false);
    this.altaGrupo.set({ name: '', sede: '', horario: '', start_date: '', end_date: '', capacity: null });
    this.aviso.set('✅ Grupo creado.');
    await this.recargarDetalle();
  }

  async abrirGrupo(g: GrupoCapacitacion) {
    this.grupoId.set(g.id);
    this.grupoTab.set('participantes');
    this.resultadoLote.set(null);
    this.busqueda.set('');
    this.encontrados.set([]);
    await this.cargarParticipantes();
  }

  async cargarParticipantes() {
    const id = this.grupoId();
    if (!id) return;
    this.cargandoParticipantes.set(true);
    try { this.participantes.set(await this.svc.participantes(id)); }
    catch (e) { this.aviso.set(apiErrorMessage(e)); }
    finally { this.cargandoParticipantes.set(false); }
  }

  private temporizador: ReturnType<typeof setTimeout> | null = null;
  buscar(q: string) {
    this.busqueda.set(q);
    if (this.temporizador) clearTimeout(this.temporizador);
    if (q.trim().length < 2) { this.encontrados.set([]); return; }
    this.temporizador = setTimeout(async () => {
      try { this.encontrados.set(await this.svc.candidatos(q.trim())); } catch { this.encontrados.set([]); }
    }, 300);
  }

  async inscribir(ids: string[]) {
    const id = this.grupoId();
    if (!id || !ids.length) return;
    const r = await this.svc.inscribir(id, ids);
    if (!r.ok || !r.data) { this.resultadoLote.set({ titulo: 'Inscripción', ok: 0, fallos: [r.error ?? 'No se pudo inscribir.'] }); return; }
    const nombre = (uid: string) => this.encontrados().find(x => x.id === uid)?.full_name ?? uid;
    this.resultadoLote.set({
      titulo: 'Inscripción', ok: r.data.filter(x => x.ok).length,
      fallos: r.data.filter(x => !x.ok).map(x => `${nombre(x.user_id)}: ${x.error}`),
    });
    this.busqueda.set('');
    this.encontrados.set([]);
    await Promise.all([this.cargarParticipantes(), this.recargarDetalle()]);
  }

  async baja(p: ParticipanteCapacitacion) {
    const ok = await this.confirm.ask({
      title: 'Dar de baja', message: `¿Dar de baja a ${p.nombre} de este grupo?`,
      detail: 'Conserva su avance; se puede volver a inscribir.', confirmText: 'Sí, dar de baja',
    });
    if (!ok) return;
    const r = await this.svc.darDeBaja(p.enrollment_id);
    this.aviso.set(r.ok ? 'Baja registrada.' : (r.error ?? 'No se pudo dar de baja.'));
    if (r.ok) await Promise.all([this.cargarParticipantes(), this.recargarDetalle()]);
  }

  async emitirConstancias() {
    const id = this.grupoId();
    if (!id) return;
    const ok = await this.confirm.ask({
      title: 'Emitir constancias', message: '¿Emitir la constancia a quienes ya cumplen el criterio del curso?',
      detail: this.esEnLinea() ? 'Cumple quien terminó todos los elementos requeridos.' : `Cumple quien tiene al menos ${this.detalle()?.curso.asistencia_minima ?? 80}% de asistencia.`,
      confirmText: 'Sí, emitir',
    });
    if (!ok) return;
    const r = await this.svc.emitirConstancias(id);
    if (!r.ok || !r.data) { this.resultadoLote.set({ titulo: 'Constancias', ok: 0, fallos: [r.error ?? 'No se pudieron emitir.'] }); return; }
    this.resultadoLote.set({
      titulo: 'Constancias', ok: r.data.filter(x => x.ok).length,
      fallos: r.data.filter(x => !x.ok).map(x => `${x.nombre}: ${x.error}`),
    });
    await this.cargarParticipantes();
  }

  async verConstancia(p: ParticipanteCapacitacion) {
    try {
      const url = await this.pdf.getFormatoBlobUrl('constancia', p.enrollment_id, this.auth.getToken());
      this.pdfPreview.open({ title: 'Constancia de participación', blobUrl: url, fileName: nombrePdf('Constancia de participación', this.detalle()?.curso?.name, p.nombre) });
    } catch { this.aviso.set('No se pudo generar la constancia.'); }
  }

  // ── Contenido en línea ──
  async crearSeccion() {
    const d = this.detalle();
    const titulo = this.nuevaSeccion().trim();
    if (!d || titulo.length < 2) return;
    const r = await this.svc.crearSeccion(d.curso.id, { titulo });
    if (!r.ok) { this.aviso.set(r.error ?? 'No se pudo crear la sección.'); return; }
    this.nuevaSeccion.set('');
    await this.recargarDetalle();
  }

  async renombrarSeccion(s: SeccionCurso, titulo: string) {
    if (titulo.trim().length < 2 || titulo.trim() === s.titulo) return;
    const r = await this.svc.editarSeccion(s.id, { titulo: titulo.trim() });
    if (!r.ok) this.aviso.set(r.error ?? 'No se pudo renombrar.');
    await this.recargarDetalle();
  }

  async alternarSeccion(s: SeccionCurso) {
    const r = await this.svc.editarSeccion(s.id, { visible: !s.visible });
    if (!r.ok) this.aviso.set(r.error ?? 'No se pudo cambiar la sección.');
    await this.recargarDetalle();
  }

  async borrarSeccion(s: SeccionCurso) {
    const ok = await this.confirm.ask({
      title: 'Borrar sección', message: `¿Borrar «${s.titulo}» y sus ${s.items.length} elemento(s)?`,
      detail: 'También se borra el avance de los participantes en esos elementos. No se puede deshacer.', confirmText: 'Sí, borrar',
    });
    if (!ok) return;
    const r = await this.svc.borrarSeccion(s.id);
    if (!r.ok) this.aviso.set(r.error ?? 'No se pudo borrar.');
    await this.recargarDetalle();
  }

  /** Intercambia el orden con el vecino (arriba o abajo). */
  async moverSeccion(i: number, delta: -1 | 1) {
    const l = this.detalle()?.secciones ?? [];
    const a = l[i], b = l[i + delta];
    if (!a || !b) return;
    await Promise.all([this.svc.editarSeccion(a.id, { orden: b.orden }), this.svc.editarSeccion(b.id, { orden: a.orden })]);
    await this.recargarDetalle();
  }

  async moverItem(s: SeccionCurso, i: number, delta: -1 | 1) {
    const a = s.items[i], b = s.items[i + delta];
    if (!a || !b) return;
    await Promise.all([this.svc.editarItem(a.id, { orden: b.orden }), this.svc.editarItem(b.id, { orden: a.orden })]);
    await this.recargarDetalle();
  }

  nuevoItem(s: SeccionCurso) {
    this.formItem.set({ id: null, seccionId: s.id, tipo: 'texto', titulo: '', texto: '', url: '', descripcion: '', requerido: true, disponible_desde: '', requiere_anterior: false });
  }

  editarItem(it: ItemCurso) {
    this.formItem.set({
      id: it.id, seccionId: it.section_id, tipo: it.tipo, titulo: it.titulo, texto: it.contenido.texto ?? '', url: it.contenido.url ?? '',
      descripcion: it.contenido.descripcion ?? '', requerido: it.requerido, disponible_desde: it.disponible_desde?.slice(0, 10) ?? '',
      requiere_anterior: it.requiere_anterior,
    });
  }

  setItem<K extends keyof FormItem>(k: K, v: FormItem[K]) { this.formItem.update(f => (f ? { ...f, [k]: v } : f)); }

  async guardarItem() {
    const f = this.formItem();
    if (!f) return;
    if (f.titulo.trim().length < 2) { this.aviso.set('Ponle título al elemento.'); return; }
    if (f.tipo === 'texto' ? !f.texto.trim() : !/^https:\/\//i.test(f.url.trim())) {
      this.aviso.set(f.tipo === 'texto' ? 'Escribe el texto.' : 'La dirección debe empezar con https://');
      return;
    }
    const datos: Partial<ItemCurso> = {
      tipo: f.tipo, titulo: f.titulo.trim(), requerido: f.requerido, requiere_anterior: f.requiere_anterior,
      disponible_desde: f.disponible_desde || null,
      contenido: f.tipo === 'texto' ? { texto: f.texto.trim() } : { url: f.url.trim(), ...(f.descripcion.trim() ? { descripcion: f.descripcion.trim() } : {}) },
    };
    const r = f.id ? await this.svc.editarItem(f.id, datos) : await this.svc.crearItem(f.seccionId, datos);
    if (!r.ok) { this.aviso.set(r.error ?? 'No se pudo guardar el elemento.'); return; }
    this.formItem.set(null);
    await this.recargarDetalle();
  }

  async alternarItem(it: ItemCurso) {
    const r = await this.svc.editarItem(it.id, { visible: !it.visible });
    if (!r.ok) this.aviso.set(r.error ?? 'No se pudo cambiar el elemento.');
    await this.recargarDetalle();
  }

  async borrarItem(it: ItemCurso) {
    const ok = await this.confirm.ask({
      title: 'Borrar elemento', message: `¿Borrar «${it.titulo}»?`,
      detail: 'También se borra el avance de los participantes en este elemento.', confirmText: 'Sí, borrar',
    });
    if (!ok) return;
    const r = await this.svc.borrarItem(it.id);
    if (!r.ok) this.aviso.set(r.error ?? 'No se pudo borrar.');
    await this.recargarDetalle();
  }

  iconoItem(t: TipoItem) { return TIPOS_ITEM.find(x => x.id === t)?.icono ?? '•'; }
}
