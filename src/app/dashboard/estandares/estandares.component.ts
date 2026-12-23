import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ReactiveFormsModule, FormsModule, FormBuilder, Validators } from '@angular/forms';
import {
  EstandaresService, Estandar, GuiaObservacion, Reactivo, InstrumentoTipo,
} from '../../core/services/estandares.service';
import { DiagnosticQuestionsService, CreateDiagnosticQuestion, DiagnosticQuestionOption } from '../../core/services/diagnostic-questions.service';
import { readXlsx } from '../../core/utils/xlsx-reader';
import { BateriaEditable, BateriaPreguntaEditable } from '../../core/services/estandares.service';
import { buildIecPreview, criterioDeCodigo, IecImportPreview } from '../../core/utils/iec-import';
import { DiagnosticQuestion, DiagnosticQuestionType } from '../../core/services/stages.service';

type View = 'list' | 'detail';

export const INSTRUMENTO_TIPOS: { value: InstrumentoTipo; label: string; hint: string }[] = [
  { value: 'guia_observacion', label: 'Guía de observación', hint: 'Desempeños que el evaluador observa.' },
  { value: 'lista_cotejo', label: 'Lista de cotejo', hint: 'Producto que el candidato entrega (sube un archivo).' },
  { value: 'cuestionario', label: 'Cuestionario', hint: 'Conocimientos; el evaluador registra si respondió correcto.' },
];
interface DiagOptionDraft { id: string; text: string; left: string; right: string }

import { acceptDe, ayudaDe, validarArchivo } from '../../core/utils/politica-archivos';
import { buildCategories, categoryOf, resolveCategoryMeta, CategoryMeta } from '../../shared/estandar-categories';
import { nuevoId } from '../../core/utils/ids';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';
@Component({
  selector: 'app-estandares',
  standalone: true,
  imports: [PaginadorComponent, CommonModule, ReactiveFormsModule, FormsModule],
  templateUrl: './estandares.component.html',
  styleUrl: './estandares.component.css',
})
export class EstandaresComponent implements OnInit {
  private readonly dialogo = inject(ConfirmDialogService);
  readonly pag = paginar(() => this.filteredEstandares());
  protected readonly acceptDe = acceptDe;
  protected readonly ayudaDe = ayudaDe;
  private readonly svc = inject(EstandaresService);
  private readonly diagSvc = inject(DiagnosticQuestionsService);
  private readonly confirmSvc = inject(ConfirmDialogService);
  private readonly fb = inject(FormBuilder);

  // ─── State ───────────────────────────────────────────────────────────────
  view = signal<View>('list');
  loading = signal(false);
  toast = signal('');

  estandares = signal<Estandar[]>([]);
  search = signal('');
  categoryFilter = signal<string>('TODAS');
  selectedEstandar = signal<Estandar | null>(null);
  categories = computed(() => buildCategories(this.estandares()));
  catName(e: Estandar): string { return categoryOf(e); }
  catMeta(e: Estandar): CategoryMeta { return resolveCategoryMeta(categoryOf(e)); }

  /** Vigentes = se ofrecen en el catálogo público; no vigentes = ocultos sin borrarlos. */
  estadoFilter = signal<'todos' | 'vigentes' | 'ocultos'>('todos');
  filteredEstandares = computed(() => {
    const q = this.search().trim().toLowerCase();
    const cat = this.categoryFilter();
    const estado = this.estadoFilter();
    return this.estandares().filter(e => (cat === 'TODAS' || categoryOf(e) === cat)
      && (estado === 'todos' || e.vigente === (estado === 'vigentes'))
      && (!q || e.codigo.toLowerCase().includes(q) || e.nombre.toLowerCase().includes(q) || (e.categoria?.toLowerCase().includes(q) ?? false)));
  });
  totalVigentes = computed(() => this.estandares().filter(e => e.vigente).length);

  /** Muestra u oculta el estándar en el catálogo público sin borrarlo. */
  async alternarVigente(e: Estandar, ev: Event) {
    ev.stopPropagation();
    const r = await this.svc.update(e.id, { vigente: !e.vigente });
    if (!r) { this.showToast('No se pudo cambiar el estado del estándar.'); return; }
    this.estandares.update(l => l.map(x => x.id === e.id ? { ...x, vigente: !e.vigente } : x));
    this.showToast(!e.vigente ? `${e.codigo} ya aparece en el catálogo público.` : `${e.codigo} se ocultó del catálogo público.`);
  }

  // ─── Modal: Estándar ───────────────────────────────────────────────────────
  showEstandarModal = signal(false);
  editingEstandar = signal<Estandar | null>(null);
  estandarForm = this.fb.group({
    codigo:    ['', [Validators.required, Validators.minLength(1)]],
    nombre:    ['', [Validators.required, Validators.minLength(3)]],
    categoria: [''],
    vigente:   [true],
  });

  // ─── Modal: Guía de Observación ────────────────────────────────────────────
  showGuiaModal = signal(false);
  editingGuia = signal<GuiaObservacion | null>(null);
  guiaForm = this.fb.group({
    titulo:        ['', [Validators.required, Validators.minLength(1)]],
    instrucciones: [''],
    orden:         [1, [Validators.min(1)]],
    tipo:          ['guia_observacion' as InstrumentoTipo],
    producto:      [''],
    elemento:      [null as number | null],
  });
  readonly instrumentoTipos = INSTRUMENTO_TIPOS;

  // ─── Cuestionario en línea (liga de Google Forms u otro) ───────────────────
  // Una sola liga por estándar aunque tenga varios cuestionarios: se guarda igual en todos.
  /** Interruptor de la barra del instrumento: muestra el campo de la liga. */
  ligaActiva = signal(false);
  /** Lo escrito en el campo; null = sin tocar, se muestra la guardada. */
  ligaEscrita = signal<string | null>(null);
  guardandoLiga = signal(false);
  cuestionarios = computed(() => (this.selectedEstandar()?.guias ?? []).filter(g => g.tipo === 'cuestionario'));
  ligaGuardada = computed(() => this.cuestionarios().find(g => !!g.url_formulario)?.url_formulario ?? '');
  liga = computed(() => this.ligaEscrita() ?? this.ligaGuardada());
  /** Vacía no marca error, pero no se puede guardar: para quitarla se apaga el interruptor. */
  ligaValida = computed(() => /^(https:\/\/\S+)?$/.test(this.liga().trim()));
  ligaPorGuardar = computed(() => !!this.liga().trim() && this.liga().trim() !== this.ligaGuardada());

  // ─── Ficha técnica del EC (la diapositiva del estándar) ────────────────────
  editingFicha = signal(false);
  fichaForm = this.fb.group({
    fecha_dof:      [''],
    nivel:          [''],
    proposito:      [''],
    puntaje_minimo: [null as number | null],
    url_estandar:   [''],
  });
  fichaElementos = signal<{ numero: number; nombre: string }[]>([]);

  /** Totales del IEC: el puntaje máximo es la suma de pesos de los reactivos regulares (los AHV solo restan). */
  iecResumen = computed(() => {
    const guias = this.selectedEstandar()?.guias ?? [];
    let max = 0; let reactivos = 0; let ahv = 0;
    const porTipo: Record<string, number> = { guia_observacion: 0, lista_cotejo: 0, cuestionario: 0 };
    for (const g of guias) {
      porTipo[g.tipo ?? 'guia_observacion']++;
      for (const r of g.reactivos ?? []) {
        reactivos++;
        if (r.es_actitud_valor) ahv++;
        else max += Number(r.peso) || 0;
      }
    }
    return { max: Math.round(max * 100) / 100, reactivos, ahv, porTipo };
  });

  // ─── Modal: Reactivo ───────────────────────────────────────────────────────
  showReactivoModal = signal(false);
  editingReactivo = signal<Reactivo | null>(null);
  editingReactivoGuiaId = signal<string | null>(null);
  reactivoForm = this.fb.group({
    codigo_reactivo:  ['', [Validators.required, Validators.minLength(1)]],
    descripcion:      ['', [Validators.required, Validators.minLength(1)]],
    peso:             [0, [Validators.required, Validators.min(0)]],
    es_actitud_valor: [false],
    orden:            [1, [Validators.min(1)]],
  });

  // ─── Examen Diagnóstico (banco oficial por estándar) ───────────────────────
  diagQuestions = signal<DiagnosticQuestion[]>([]);
  diagLoading = signal(false);
  diagTotalPoints = computed(() => this.diagQuestions().reduce((sum, q) => sum + Number(q.points), 0));

  showQuestionModal = signal(false);
  editingQuestion = signal<DiagnosticQuestion | null>(null);
  qType = signal<DiagnosticQuestionType>('opcion_multiple');
  qPrompt = signal('');
  qPoints = signal('1');
  qOptions = signal<DiagOptionDraft[]>([]);
  qCorrectId = signal('');
  savingQuestion = signal(false);

  // ─── Lifecycle ───────────────────────────────────────────────────────────
  async ngOnInit() {
    await this.loadEstandares();
  }

  async loadEstandares() {
    this.loading.set(true);
    this.estandares.set(await this.svc.list());
    this.loading.set(false);
  }

  private showToast(msg: string) {
    this.toast.set(msg);
    setTimeout(() => this.toast.set(''), 3000);
  }

  // ─── Navegación ────────────────────────────────────────────────────────────
  async openDetail(e: Estandar) {
    this.loading.set(true);
    const full = await this.svc.getOne(e.id);
    this.selectedEstandar.set(full);
    this.view.set('detail');
    this.loading.set(false);
    this.ligaEscrita.set(null);
    this.ligaActiva.set(!!this.ligaGuardada());
    if (full) await this.loadDiagQuestions(full.id);
  }

  backToList() {
    this.view.set('list');
    this.selectedEstandar.set(null);
  }

  private async refreshSelected() {
    const current = this.selectedEstandar();
    if (!current) return;
    const full = await this.svc.getOne(current.id);
    this.selectedEstandar.set(full);
  }

  // ─── Estándar CRUD ─────────────────────────────────────────────────────────
  openNewEstandar() {
    this.editingEstandar.set(null);
    this.estandarForm.reset({ codigo: '', nombre: '', categoria: '', vigente: true });
    this.showEstandarModal.set(true);
  }

  openEditEstandar(e: Estandar, ev: Event) {
    ev.stopPropagation();
    this.editingEstandar.set(e);
    this.estandarForm.reset({
      codigo: e.codigo, nombre: e.nombre, categoria: e.categoria ?? '', vigente: e.vigente,
    });
    this.showEstandarModal.set(true);
  }

  async saveEstandar() {
    if (this.estandarForm.invalid) { this.estandarForm.markAllAsTouched(); return; }
    this.loading.set(true);
    const val = this.estandarForm.value;
    const payload = {
      codigo: val.codigo!.trim(),
      nombre: val.nombre!.trim(),
      categoria: val.categoria?.trim() || undefined,
      vigente: val.vigente ?? true,
    };
    const editing = this.editingEstandar();
    const result = editing
      ? await this.svc.update(editing.id, payload)
      : await this.svc.create(payload);
    this.loading.set(false);
    if (result) {
      this.showToast(editing ? 'Estándar actualizado.' : 'Estándar creado.');
      this.showEstandarModal.set(false);
      await this.loadEstandares();
      if (editing && this.selectedEstandar()?.id === editing.id) await this.refreshSelected();
    } else {
      this.showToast('No se pudo guardar el estándar (¿código duplicado?).');
    }
  }

  /** Marca una nueva versión del estándar seleccionado (incrementa version, deja editar el código a mano). */
  async bumpVersion() {
    const e = this.selectedEstandar();
    if (!e) return;
    const nextVersion = (e.version ?? 1) + 1;
    const suggestion = e.codigo.replace(/\.\d+$/, '') + '.' + String(nextVersion).padStart(2, '0');
    const nuevoCodigo = await this.dialogo.pedirTexto({ title: `Versión ${nextVersion}`, message: 'Nuevo código para la versión (puedes editarlo).', valorInicial: suggestion, requerido: true, confirmText: 'Crear versión' });
    if (nuevoCodigo === null) return;
    this.loading.set(true);
    const result = await this.svc.update(e.id, { codigo: nuevoCodigo.trim(), version: nextVersion });
    this.loading.set(false);
    if (result) {
      this.showToast(`Estándar actualizado a la versión ${nextVersion}.`);
      await this.refreshSelected();
      await this.loadEstandares();
    } else {
      this.showToast('No se pudo actualizar la versión.');
    }
  }

  async deleteEstandar(e: Estandar, ev: Event) {
    ev.stopPropagation();
    const ok1 = await this.confirmSvc.ask({
      title: 'Eliminar estándar',
      message: `¿Eliminar el estándar "${e.codigo}"? Se eliminarán también sus guías y reactivos.`,
      detail: `Se perderán permanentemente todas las guías de observación y reactivos del estándar "${e.codigo}", junto con cualquier evaluación que dependa de ellos. Esta acción no se puede deshacer.`,
    });
    if (!ok1) return;
    const ok = await this.svc.remove(e.id);
    if (ok) {
      this.showToast('Estándar eliminado.');
      await this.loadEstandares();
    }
  }

  // ─── Baterías de preguntas ─────────────────────────────────────────────────
  batEditor = signal<BateriaEditable[] | null>(null);
  batAdvertencias = signal<string[]>([]);
  batFileName = signal('');
  batBusy = signal(false);
  batError = signal('');

  /** Reactivos que pueden llevar batería: cuestionarios y situaciones emergentes. */
  private batBase(): BateriaEditable[] {
    const salida: BateriaEditable[] = [];
    for (const g of this.selectedEstandar()?.guias ?? []) {
      for (const r of g.reactivos ?? []) {
        const criterio = r.criterio || criterioDeCodigo(r.codigo_reactivo);
        if (g.tipo === 'cuestionario' || /^R\d/i.test(criterio)) {
          salida.push({ reactivo_id: r.id, codigo_reactivo: r.codigo_reactivo, titulo: r.descripcion, preguntas: [] });
        }
      }
    }
    return salida;
  }

  private batMezclar(sobre: { reactivo_id: string | null; preguntas: BateriaPreguntaEditable[] }[], base: BateriaEditable[]) {
    return base.map(b => {
      const nueva = sobre.find(s => s.reactivo_id === b.reactivo_id);
      return nueva ? { ...b, preguntas: nueva.preguntas } : b;
    });
  }

  async openBaterias() {
    const est = this.selectedEstandar();
    if (!est) return;
    this.batBusy.set(true);
    try {
      this.batEditor.set(this.batMezclar(await this.svc.listBaterias(est.id), this.batBase()));
      this.batAdvertencias.set([]);
      this.batError.set('');
      this.batFileName.set('');
    } catch (e: any) {
      this.showToast(e?.error?.message ?? 'No se pudieron cargar las baterías.');
    }
    this.batBusy.set(false);
  }

  async onBateriaFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const est = this.selectedEstandar();
    if (!file || !est) return;
    const motivo = validarArchivo(file, 'documentoIec');
    if (motivo) { this.batError.set(motivo); return; }
    this.batBusy.set(true);
    this.batError.set('');
    this.batFileName.set(file.name);
    try {
      const res = await this.svc.analizarBaterias(est.id, file);
      this.batEditor.update(actual => this.batMezclar(res.baterias, actual ?? this.batBase()));
      this.batAdvertencias.set(res.advertencias);
    } catch (e: any) {
      const msg = e?.error?.message;
      this.batError.set(Array.isArray(msg) ? msg.join(', ') : (msg ?? 'No se pudo leer el documento.'));
    }
    this.batBusy.set(false);
  }

  private batPatch(bi: number, pi: number, cambio: (p: BateriaPreguntaEditable) => BateriaPreguntaEditable) {
    this.batEditor.update(lista => lista && lista.map((b, i) => i !== bi ? b : {
      ...b, preguntas: b.preguntas.map((p, j) => j === pi ? cambio(p) : p),
    }));
  }
  setBatEnunciado(bi: number, pi: number, enunciado: string) { this.batPatch(bi, pi, p => ({ ...p, enunciado })); }
  setBatOpcion(bi: number, pi: number, oi: number, texto: string) {
    this.batPatch(bi, pi, p => ({ ...p, opciones: p.opciones.map((o, k) => k === oi ? { ...o, texto } : o) }));
  }
  setBatCorrecta(bi: number, pi: number, correcta: string) { this.batPatch(bi, pi, p => ({ ...p, correcta })); }
  addBatOpcion(bi: number, pi: number) {
    this.batPatch(bi, pi, p => ({ ...p, opciones: [...p.opciones, { id: String.fromCharCode(97 + p.opciones.length), texto: '' }] }));
  }
  addBatPregunta(bi: number) {
    this.batEditor.update(lista => lista && lista.map((b, i) => i !== bi ? b : {
      ...b,
      preguntas: [...b.preguntas, {
        orden: Math.max(0, ...b.preguntas.map(p => p.orden)) + 1, enunciado: '', correcta: null,
        opciones: [{ id: 'a', texto: '' }, { id: 'b', texto: '' }, { id: 'c', texto: '' }],
      }],
    }));
  }
  removeBatPregunta(bi: number, pi: number) {
    this.batEditor.update(lista => lista && lista.map((b, i) => i !== bi ? b : { ...b, preguntas: b.preguntas.filter((_, j) => j !== pi) }));
  }

  async saveBaterias() {
    const est = this.selectedEstandar();
    const lista = this.batEditor();
    if (!est || !lista) return;
    for (const b of lista) {
      for (const p of b.preguntas) {
        const donde = `${b.codigo_reactivo}, pregunta ${p.orden}`;
        if (!p.enunciado.trim()) { this.batError.set(`${donde}: escribe el enunciado.`); return; }
        if (p.opciones.length < 2 || p.opciones.some(o => !o.texto.trim())) { this.batError.set(`${donde}: completa sus opciones.`); return; }
        if (!p.opciones.some(o => o.id === p.correcta)) { this.batError.set(`${donde}: marca la respuesta correcta.`); return; }
      }
    }
    this.batBusy.set(true);
    this.batError.set('');
    try {
      const res = await this.svc.guardarBaterias(est.id, lista.map(b => ({ reactivo_id: b.reactivo_id, preguntas: b.preguntas })));
      this.showToast(`Baterías guardadas: ${res.preguntas} preguntas.`);
      this.batEditor.set(null);
    } catch (e: any) {
      const msg = e?.error?.message;
      this.batError.set(Array.isArray(msg) ? msg.join(', ') : (msg ?? 'No se pudieron guardar las baterías.'));
    }
    this.batBusy.set(false);
  }

  // ─── Importar IEC desde Excel ──────────────────────────────────────────────
  iecPreview = signal<IecImportPreview | null>(null);
  iecFileName = signal('');
  iecReplace = signal(true);
  iecImporting = signal(false);
  iecError = signal('');

  async onIecFileSelected(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const motivo = validarArchivo(file, 'excelIec');
    if (motivo) { this.iecError.set(motivo); this.showToast(motivo); return; }
    this.iecError.set('');
    this.iecFileName.set(file.name);
    try {
      const preview = buildIecPreview(await readXlsx(file));
      this.iecPreview.set(preview);
      this.iecReplace.set(true);
    } catch (e: any) {
      this.iecPreview.set(null);
      this.iecError.set(e?.message ?? 'No se pudo leer el archivo.');
      this.showToast(this.iecError());
    }
  }

  updateIecProducto(i: number, producto: string) {
    this.iecPreview.update(p => p ? {
      ...p,
      instrumentos: p.instrumentos.map((inst, idx) => idx === i
        ? { ...inst, producto, titulo: `Lista de cotejo — ${producto}` } : inst),
    } : p);
  }

  pesoInstrumento(inst: IecImportPreview['instrumentos'][number]): number {
    return Math.round(inst.reactivos.filter(r => !r.es_actitud_valor).reduce((s, r) => s + r.peso, 0) * 100) / 100;
  }

  async confirmIecImport() {
    const est = this.selectedEstandar();
    const preview = this.iecPreview();
    if (!est || !preview) return;
    const liga = this.ligaGuardada();
    this.iecImporting.set(true);
    const res = await this.svc.importIec(est.id, {
      replace: this.iecReplace(),
      retroalimentacion: preview.retroalimentacion,
      instrumentos: preview.instrumentos.map(i => ({
        titulo: i.titulo, tipo: i.tipo, producto: i.producto, elemento: i.elemento, reactivos: i.reactivos,
      })),
    });
    this.iecImporting.set(false);
    if (res.ok) {
      this.showToast(`Instrumento importado: ${res.data?.guias} instrumentos, ${res.data?.reactivos} reactivos.`);
      this.iecPreview.set(null);
      await this.refreshSelected();
      // Los cuestionarios importados llegan sin liga: conservan la del estándar.
      if (liga) await this.ponerLiga(liga);
    } else {
      this.showToast(res.error ?? 'No se pudo importar el instrumento.');
    }
  }

  // ─── Ficha técnica ─────────────────────────────────────────────────────────
  openEditFicha() {
    const e = this.selectedEstandar();
    if (!e) return;
    this.fichaForm.reset({
      fecha_dof: e.fecha_dof ? String(e.fecha_dof).slice(0, 10) : '',
      nivel: e.nivel ?? '',
      proposito: e.proposito ?? '',
      puntaje_minimo: e.puntaje_minimo ?? null,
      url_estandar: e.url_estandar ?? '',
    });
    this.fichaElementos.set([...(e.elementos ?? [])]);
    this.editingFicha.set(true);
  }

  addElemento() {
    this.fichaElementos.update(list => [...list, { numero: list.length + 1, nombre: '' }]);
  }
  updateElemento(i: number, nombre: string) {
    this.fichaElementos.update(list => list.map((el, idx) => idx === i ? { ...el, nombre } : el));
  }
  removeElemento(i: number) {
    this.fichaElementos.update(list => list.filter((_, idx) => idx !== i).map((el, idx) => ({ ...el, numero: idx + 1 })));
  }

  async saveFicha() {
    const e = this.selectedEstandar();
    if (!e) return;
    const v = this.fichaForm.value;
    this.loading.set(true);
    const result = await this.svc.update(e.id, {
      fecha_dof: v.fecha_dof || null,
      nivel: v.nivel?.trim() || null,
      proposito: v.proposito?.trim() || null,
      puntaje_minimo: v.puntaje_minimo != null && String(v.puntaje_minimo) !== '' ? Number(v.puntaje_minimo) : null,
      url_estandar: v.url_estandar?.trim() || null,
      elementos: this.fichaElementos().filter(el => el.nombre.trim()).map((el, idx) => ({ numero: idx + 1, nombre: el.nombre.trim() })),
    });
    this.loading.set(false);
    if (result) {
      this.showToast('Ficha del estándar guardada.');
      this.editingFicha.set(false);
      await this.refreshSelected();
    } else {
      this.showToast('No se pudo guardar la ficha (¿ya corriste la migración supabase_proceso_simplificado.sql?).');
    }
  }

  // ─── Instrumento (guía / lista de cotejo / cuestionario) CRUD ──────────────
  tipoLabel(tipo: InstrumentoTipo | undefined): string {
    return INSTRUMENTO_TIPOS.find(t => t.value === (tipo ?? 'guia_observacion'))?.label ?? 'Guía de observación';
  }

  openNewGuia(tipo: InstrumentoTipo = 'guia_observacion') {
    this.editingGuia.set(null);
    const guias = this.selectedEstandar()?.guias ?? [];
    const nextOrden = guias.length + 1;
    const delTipo = guias.filter(g => (g.tipo ?? 'guia_observacion') === tipo).length + 1;
    this.guiaForm.reset({
      titulo: `${this.tipoLabel(tipo)} ${delTipo}`, instrucciones: '', orden: nextOrden,
      tipo, producto: '', elemento: null,
    });
    this.showGuiaModal.set(true);
  }

  openEditGuia(g: GuiaObservacion) {
    this.editingGuia.set(g);
    this.guiaForm.reset({
      titulo: g.titulo, instrucciones: g.instrucciones ?? '', orden: g.orden,
      tipo: g.tipo ?? 'guia_observacion', producto: g.producto ?? '', elemento: g.elemento ?? null,
    });
    this.showGuiaModal.set(true);
  }

  async saveGuia() {
    if (this.guiaForm.invalid) {
      this.guiaForm.markAllAsTouched();
      return;
    }
    const estandar = this.selectedEstandar();
    if (!estandar) return;
    this.loading.set(true);
    const val = this.guiaForm.value;
    const tipo = (val.tipo ?? 'guia_observacion') as InstrumentoTipo;
    if (tipo === 'lista_cotejo' && !val.producto?.trim()) {
      this.showToast('Indica el producto que el candidato debe entregar.');
      this.loading.set(false);
      return;
    }
    const payload = {
      titulo: val.titulo!.trim(),
      instrucciones: val.instrucciones?.trim() || undefined,
      orden: val.orden ?? 1,
      tipo,
      producto: tipo === 'lista_cotejo' ? val.producto!.trim() : null,
      elemento: val.elemento ? Number(val.elemento) : null,
      // La liga es del estándar: un cuestionario nuevo toma la que ya está guardada.
      ...(tipo === 'cuestionario' && this.ligaGuardada() ? { url_formulario: this.ligaGuardada() } : {}),
    };
    const editing = this.editingGuia();
    const result = editing
      ? await this.svc.updateGuia(editing.id, payload)
      : await this.svc.createGuia(estandar.id, payload);
    this.loading.set(false);
    if (result) {
      this.showToast(editing ? 'Guía actualizada.' : 'Guía creada.');
      this.showGuiaModal.set(false);
      await this.refreshSelected();
    } else {
      this.showToast('No se pudo guardar la guía.');
    }
  }

  async deleteGuia(g: GuiaObservacion) {
    const ok1 = await this.confirmSvc.ask({
      title: 'Eliminar guía de observación',
      message: `¿Eliminar "${g.titulo}"? Se eliminarán también sus reactivos.`,
      detail: 'Se perderán permanentemente todos los reactivos de esta guía. Esta acción no se puede deshacer.',
    });
    if (!ok1) return;
    const ok = await this.svc.removeGuia(g.id);
    if (ok) {
      this.showToast('Guía eliminada.');
      await this.refreshSelected();
    }
  }

  // ─── Cuestionario en línea ─────────────────────────────────────────────────
  /** Apagar el interruptor quita la liga guardada (con confirmación). */
  async alternarLiga() {
    if (!this.ligaActiva()) {
      this.ligaActiva.set(true);
      return;
    }
    if (this.ligaGuardada()) {
      const ok = await this.confirmSvc.ask({
        title: 'Desactivar cuestionario en línea',
        message: '¿Quitar la liga del cuestionario?',
        detail: 'Los candidatos dejarán de ver el examen en línea. Para activarlo de nuevo tendrás que volver a escribir la liga.',
        confirmText: 'Desactivar',
      });
      if (!ok || !(await this.ponerLiga(null))) return;
      this.showToast('Cuestionario en línea desactivado.');
    }
    this.ligaEscrita.set(null);
    this.ligaActiva.set(false);
  }

  async guardarLiga() {
    if (!this.ligaPorGuardar()) return;
    if (!this.ligaValida()) {
      this.showToast('La liga del cuestionario debe empezar con https://');
      return;
    }
    if (await this.ponerLiga(this.liga().trim())) {
      this.ligaEscrita.set(null);
      this.showToast('Liga guardada.');
    }
  }

  /** Deja la misma liga en todos los cuestionarios del estándar; si algo falla avisa y conserva lo escrito. */
  private async ponerLiga(url: string | null): Promise<boolean> {
    this.guardandoLiga.set(true);
    let ok = true;
    for (const g of this.cuestionarios()) {
      if ((g.url_formulario ?? null) === url) continue;
      if (!(await this.svc.updateGuia(g.id, { url_formulario: url }))) ok = false;
    }
    await this.refreshSelected();
    this.guardandoLiga.set(false);
    if (!ok) this.showToast('No se pudo guardar la liga. Revisa que la dirección esté completa.');
    return ok;
  }

  // ─── Reactivo CRUD ─────────────────────────────────────────────────────────
  openNewReactivo(g: GuiaObservacion) {
    this.editingReactivo.set(null);
    this.editingReactivoGuiaId.set(g.id);
    const nextOrden = (g.reactivos?.length ?? 0) + 1;
    this.reactivoForm.reset({ codigo_reactivo: '', descripcion: '', peso: 0, es_actitud_valor: false, orden: nextOrden });
    this.showReactivoModal.set(true);
  }

  openEditReactivo(g: GuiaObservacion, r: Reactivo) {
    this.editingReactivo.set(r);
    this.editingReactivoGuiaId.set(g.id);
    this.reactivoForm.reset({
      codigo_reactivo: r.codigo_reactivo, descripcion: r.descripcion, peso: r.peso,
      es_actitud_valor: r.es_actitud_valor, orden: r.orden,
    });
    this.showReactivoModal.set(true);
  }

  async saveReactivo() {
    if (this.reactivoForm.invalid) { this.reactivoForm.markAllAsTouched(); return; }
    const guiaId = this.editingReactivoGuiaId();
    if (!guiaId) return;
    this.loading.set(true);
    const val = this.reactivoForm.value;
    const payload = {
      codigo_reactivo: val.codigo_reactivo!.trim(),
      descripcion: val.descripcion!.trim(),
      peso: val.peso ?? 0,
      es_actitud_valor: val.es_actitud_valor ?? false,
      orden: val.orden ?? 1,
    };
    const editing = this.editingReactivo();
    const result = editing
      ? await this.svc.updateReactivo(editing.id, payload)
      : await this.svc.createReactivo(guiaId, payload);
    this.loading.set(false);
    if (result) {
      this.showToast(editing ? 'Reactivo actualizado.' : 'Reactivo agregado.');
      this.showReactivoModal.set(false);
      await this.refreshSelected();
    } else {
      this.showToast('No se pudo guardar el reactivo.');
    }
  }

  async deleteReactivo(r: Reactivo) {
    const ok1 = await this.confirmSvc.ask({
      title: 'Eliminar reactivo',
      message: `¿Eliminar el reactivo "${r.codigo_reactivo}"?`,
    });
    if (!ok1) return;
    const ok = await this.svc.removeReactivo(r.id);
    if (ok) {
      this.showToast('Reactivo eliminado.');
      await this.refreshSelected();
    }
  }

  pesoTotalGuia(g: GuiaObservacion): number {
    return Math.round((g.reactivos ?? []).reduce((sum, r) => sum + (Number(r.peso) || 0), 0) * 100) / 100;
  }

  // ─── Examen Diagnóstico CRUD ────────────────────────────────────────────
  typeLabel(t: DiagnosticQuestionType): string {
    return t === 'opcion_multiple' ? 'Opción múltiple' : t === 'abierta' ? 'Abierta' : 'Unir reactivos';
  }

  private async loadDiagQuestions(estandarId: string) {
    this.diagLoading.set(true);
    this.diagQuestions.set(await this.diagSvc.listByEstandar(estandarId));
    this.diagLoading.set(false);
  }

  openNewQuestion() {
    this.editingQuestion.set(null);
    this.resetQuestionForm();
    this.showQuestionModal.set(true);
  }

  openEditQuestion(q: DiagnosticQuestion) {
    this.editingQuestion.set(q);
    this.qType.set(q.type);
    this.qPrompt.set(q.prompt);
    this.qPoints.set(String(q.points));
    this.qOptions.set((q.options ?? []).map(o => ({ id: o.id, text: o.text ?? '', left: o.left ?? '', right: o.right ?? '' })));
    this.qCorrectId.set(q.correct_option_id ?? '');
    this.showQuestionModal.set(true);
  }

  closeQuestionModal() {
    this.showQuestionModal.set(false);
  }

  private resetQuestionForm() {
    this.qType.set('opcion_multiple');
    this.qPrompt.set('');
    this.qPoints.set('1');
    this.qOptions.set([]);
    this.qCorrectId.set('');
  }

  addOptionRow() {
    this.qOptions.update(list => [...list, { id: nuevoId(), text: '', left: '', right: '' }]);
  }

  removeOptionRow(id: string) {
    this.qOptions.update(list => list.filter(o => o.id !== id));
    if (this.qCorrectId() === id) this.qCorrectId.set('');
  }

  updateOptionField(id: string, field: 'text' | 'left' | 'right', value: string) {
    this.qOptions.update(list => list.map(o => (o.id === id ? { ...o, [field]: value } : o)));
  }

  async saveQuestion() {
    const estandar = this.selectedEstandar();
    if (!estandar) return;
    if (!this.qPrompt().trim()) { this.showToast('Escribe el enunciado de la pregunta.'); return; }

    const type = this.qType();
    let options: DiagnosticQuestionOption[] = [];
    if (type === 'opcion_multiple') {
      options = this.qOptions().filter(o => o.text.trim()).map(o => ({ id: o.id, text: o.text.trim() }));
      if (options.length < 2) { this.showToast('Agrega al menos 2 opciones.'); return; }
      if (!this.qCorrectId()) { this.showToast('Marca cuál opción es la correcta.'); return; }
    } else if (type === 'unir_reactivos') {
      options = this.qOptions()
        .filter(o => o.left.trim() && o.right.trim())
        .map(o => ({ id: o.id, left: o.left.trim(), right: o.right.trim() }));
      if (options.length < 2) { this.showToast('Agrega al menos 2 pares término-definición.'); return; }
    }

    this.savingQuestion.set(true);
    const editing = this.editingQuestion();
    const payload: Partial<CreateDiagnosticQuestion> & { estandar_id: string } = {
      estandar_id: estandar.id,
      type,
      prompt: this.qPrompt().trim(),
      options,
      correct_option_id: type === 'opcion_multiple' ? this.qCorrectId() : undefined,
      points: Number(this.qPoints()) || 1,
    };
    const ok = editing
      ? !!(await this.diagSvc.update(editing.id, payload))
      : (await this.diagSvc.create(payload as CreateDiagnosticQuestion)).ok;
    this.savingQuestion.set(false);
    if (ok) {
      this.showQuestionModal.set(false);
      this.showToast(editing ? 'Pregunta actualizada.' : 'Pregunta agregada al examen.');
      await this.loadDiagQuestions(estandar.id);
    } else {
      this.showToast('No se pudo guardar la pregunta.');
    }
  }

  async deleteQuestion(q: DiagnosticQuestion) {
    const estandar = this.selectedEstandar();
    if (!estandar) return;
    const ok1 = await this.confirmSvc.ask({
      title: 'Eliminar pregunta',
      message: '¿Eliminar esta pregunta del examen diagnóstico? Ya no aparecerá para ningún grupo de este estándar.',
    });
    if (!ok1) return;
    const ok = await this.diagSvc.remove(q.id);
    if (ok) {
      this.showToast('Pregunta eliminada.');
      await this.loadDiagQuestions(estandar.id);
    }
  }

  async moveQuestion(q: DiagnosticQuestion, dir: -1 | 1) {
    const list = this.diagQuestions();
    const idx = list.findIndex(x => x.id === q.id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) return;
    const other = list[swapIdx];
    await Promise.all([
      this.diagSvc.update(q.id, { order_index: other.order_index }),
      this.diagSvc.update(other.id, { order_index: q.order_index }),
    ]);
    const estandar = this.selectedEstandar();
    if (estandar) await this.loadDiagQuestions(estandar.id);
  }
}
