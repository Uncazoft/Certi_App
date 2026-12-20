import { Component, computed, inject, OnInit, output, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { EvidencesService, EstadoBandeja, ItemBandeja } from '../../core/services/evidences.service';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { DestinoInicio } from '../inicio/inicio-candidato.component';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';

/** Etiqueta legible de cada tipo de evidencia. */
const TIPOS: Record<string, string> = {
  diagnostico: 'Examen diagnóstico',
  producto: 'Producto',
  historica: 'Evidencia histórica',
  foto_evaluacion: 'Foto de la evaluación',
  documento_firmado: 'Documento firmado',
};

/** Observaciones frecuentes: un clic las agrega a la nota. */
const NOTAS_RAPIDAS = [
  'El archivo no se lee bien; súbelo con mejor calidad.',
  'No corresponde al producto solicitado.',
  'Está incompleto.',
  'Le falta la firma.',
  'Súbelo en PDF, por favor.',
];

interface GrupoBandeja {
  process_id: string;
  folio: string;
  candidato: string | null;
  estandar: { codigo: string; nombre: string } | null;
  items: ItemBandeja[];
  masAntigua: string;
}

interface Vista { id: string; url: string | null; tipo: 'imagen' | 'pdf' | 'otro'; segura: SafeResourceUrl | null }

/**
 * Bandeja de evidencias del evaluador: todo lo que le subieron sus
 * candidatos, en un solo lugar, para revisarlo sin abrir expediente por
 * expediente. Vista previa en la misma fila, notas rápidas y validación por
 * expediente completo.
 */
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
@Component({
  selector: 'app-bandeja-evidencias',
  standalone: true,
  imports: [PaginadorComponent, EstadoComponent],
  templateUrl: './bandeja-evidencias.component.html',
  styleUrl: './bandeja-evidencias.component.css',
})
export class BandejaEvidenciasComponent implements OnInit {
  private readonly dialogo = inject(ConfirmDialogService);
  readonly pag = paginar(() => this.grupos());
  private readonly svc = inject(EvidencesService);
  private readonly sanitizer = inject(DomSanitizer);

  /** El panel abre el expediente en su etapa. */
  ir = output<DestinoInicio>();

  readonly notasRapidas = NOTAS_RAPIDAS;
  readonly estados: { id: EstadoBandeja; etiqueta: string }[] = [
    { id: 'pendiente', etiqueta: 'Por revisar' },
    { id: 'requiere_correccion', etiqueta: 'Corrección pedida' },
    { id: 'rechazada', etiqueta: 'Rechazadas' },
  ];

  estado = signal<EstadoBandeja>('pendiente');
  cargando = signal(true);
  error = signal('');
  truncado = signal(false);
  items = signal<ItemBandeja[]>([]);

  busqueda = signal('');
  filtroEstandar = signal('');
  filtroTipo = signal('');

  /** Fila con la nota abierta y la decisión que se va a tomar. */
  notaAbierta = signal<{ id: string; status: 'requiere_correccion' | 'rechazada' } | null>(null);
  nota = signal('');
  /** Ids (o "exp:<id>") con una petición en curso. */
  enviando = signal<ReadonlySet<string>>(new Set());
  vista = signal<Vista | null>(null);
  aviso = signal<{ ok: boolean; texto: string } | null>(null);
  /** Revisadas en esta visita: el contador de la sesión. */
  revisadasHoy = signal(0);

  estandares = computed(() => {
    const m = new Map<string, string>();
    for (const i of this.items()) if (i.estandar) m.set(i.estandar.codigo, i.estandar.nombre);
    return [...m].map(([codigo, nombre]) => ({ codigo, nombre })).sort((a, b) => a.codigo.localeCompare(b.codigo));
  });
  tipos = computed(() => [...new Set(this.items().map(i => i.evidence_type))].map(id => ({ id, etiqueta: this.tipo(id) })));

  filtrados = computed(() => {
    const q = normalizar(this.busqueda());
    const ec = this.filtroEstandar();
    const tipo = this.filtroTipo();
    return this.items().filter(i =>
      (!ec || i.estandar?.codigo === ec) &&
      (!tipo || i.evidence_type === tipo) &&
      (!q || normalizar([i.candidato, i.folio, i.correo, i.file_name, i.producto, i.estandar?.codigo].join(' ')).includes(q)));
  });

  /** Por expediente; primero el que lleva más tiempo esperando. */
  grupos = computed<GrupoBandeja[]>(() => {
    const m = new Map<string, GrupoBandeja>();
    for (const i of this.filtrados()) {
      let g = m.get(i.process_id);
      if (!g) {
        g = { process_id: i.process_id, folio: i.folio, candidato: i.candidato, estandar: i.estandar, items: [], masAntigua: i.created_at };
        m.set(i.process_id, g);
      }
      g.items.push(i);
      if (i.created_at < g.masAntigua) g.masAntigua = i.created_at;
    }
    return [...m.values()].sort((a, b) => a.masAntigua.localeCompare(b.masAntigua));
  });

  hayFiltros = computed(() => !!(this.busqueda() || this.filtroEstandar() || this.filtroTipo()));
  masAntigua = computed(() => this.items().reduce<string | null>((min, i) => (!min || i.created_at < min ? i.created_at : min), null));

  async ngOnInit() { await this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    this.vista.set(null);
    this.notaAbierta.set(null);
    try {
      const r = await this.svc.bandeja(this.estado());
      this.items.set(r.items);
      this.truncado.set(r.truncado);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    } finally {
      this.cargando.set(false);
    }
  }

  async cambiarEstado(e: EstadoBandeja) {
    if (e === this.estado()) return;
    this.estado.set(e);
    this.aviso.set(null);
    await this.cargar();
  }

  limpiarFiltros() {
    this.busqueda.set('');
    this.filtroEstandar.set('');
    this.filtroTipo.set('');
  }

  // ── Vista previa ────────────────────────────────────────────────────────
  async verArchivo(i: ItemBandeja) {
    if (this.vista()?.id === i.id) { this.vista.set(null); return; }
    const tipo: Vista['tipo'] = i.mime_type?.startsWith('image/') ? 'imagen' : i.mime_type === 'application/pdf' ? 'pdf' : 'otro';
    this.vista.set({ id: i.id, url: null, tipo, segura: null });
    const url = await this.svc.getUrl(i.process_id, i.id);
    if (!url) {
      this.vista.set(null);
      this.aviso.set({ ok: false, texto: `No se pudo abrir «${i.file_name}».` });
      return;
    }
    if (tipo === 'otro') {
      window.open(url, '_blank', 'noopener');
      this.vista.set(null);
      return;
    }
    // La URL firmada viene de nuestro backend (Supabase Storage, 10 min).
    this.vista.set({ id: i.id, url, tipo, segura: tipo === 'pdf' ? this.sanitizer.bypassSecurityTrustResourceUrl(url) : null });
  }

  // ── Revisión ────────────────────────────────────────────────────────────
  abrirNota(i: ItemBandeja, status: 'requiere_correccion' | 'rechazada') {
    const actual = this.notaAbierta();
    if (actual?.id === i.id && actual.status === status) { this.notaAbierta.set(null); return; }
    this.notaAbierta.set({ id: i.id, status });
    this.nota.set(i.notes ?? '');
  }
  agregarNota(texto: string) {
    const n = this.nota().trim();
    this.nota.set(n ? `${n} ${texto}` : texto);
  }

  async validar(i: ItemBandeja) { await this.revisar(i, 'validada'); }

  async enviarNota(i: ItemBandeja) {
    const abierta = this.notaAbierta();
    const nota = this.nota().trim();
    if (!abierta || !nota) return;
    await this.revisar(i, abierta.status, nota);
  }

  private async revisar(i: ItemBandeja, status: 'validada' | 'requiere_correccion' | 'rechazada', notes?: string) {
    if (this.ocupado(i.id)) return;
    this.marcar(i.id, true);
    const r = await this.svc.revisar(i.process_id, i.id, status, notes);
    this.marcar(i.id, false);
    if (!r.ok) { this.aviso.set({ ok: false, texto: r.error ?? 'No se pudo guardar la revisión.' }); return; }
    this.quitar(i.id);
    this.revisadasHoy.update(n => n + 1);
    const verbo = status === 'validada' ? 'Validaste' : status === 'rechazada' ? 'Rechazaste' : 'Pediste corregir';
    this.aviso.set({ ok: true, texto: `${verbo} «${i.file_name}» de ${i.candidato ?? i.folio}. El candidato ya recibió el aviso.` });
  }

  /** Valida todo lo que queda de un expediente. */
  async validarTodas(g: GrupoBandeja) {
    const clave = 'exp:' + g.process_id;
    const casos = g.items.filter(i => !i.bloqueada);
    if (!casos.length || this.ocupado(clave)) return;
    if (!(await this.dialogo.ask({ title: 'Validar evidencias', message: `¿Validar las ${casos.length} evidencias de ${g.candidato ?? g.folio}? Revisa que las hayas visto antes.`, unPaso: true, confirmText: 'Validar todas' }))) return;
    this.marcar(clave, true);
    let ok = 0;
    const fallos: string[] = [];
    for (const i of casos) {
      const r = await this.svc.revisar(i.process_id, i.id, 'validada');
      if (r.ok) { ok++; this.quitar(i.id); } else fallos.push(`${i.file_name}: ${r.error}`);
    }
    this.marcar(clave, false);
    this.revisadasHoy.update(n => n + ok);
    this.aviso.set({
      ok: !fallos.length,
      texto: `Validaste ${ok} ${ok === 1 ? 'evidencia' : 'evidencias'} de ${g.candidato ?? g.folio}.${fallos.length ? ' No se pudo con: ' + fallos.join(' · ') : ''}`,
    });
  }

  abrirExpediente(g: GrupoBandeja) {
    const etapa = g.items.every(i => i.evidence_type === 'diagnostico') ? 'DIAGNOSTICO' : 'RECOPILACION_EVIDENCIAS';
    this.ir.emit({ tab: 'mis-procesos', exp: g.process_id, etapa });
  }

  // ── Utilidades de la vista ──────────────────────────────────────────────
  ocupado(clave: string) { return this.enviando().has(clave); }
  private marcar(clave: string, activo: boolean) {
    this.enviando.update(s => { const n = new Set(s); if (activo) n.add(clave); else n.delete(clave); return n; });
  }
  private quitar(id: string) {
    this.items.update(l => l.filter(x => x.id !== id));
    if (this.vista()?.id === id) this.vista.set(null);
    if (this.notaAbierta()?.id === id) this.notaAbierta.set(null);
  }

  tipo(t: string) { return TIPOS[t] ?? t; }
  icono(i: ItemBandeja) { return i.mime_type?.startsWith('image/') ? '🖼️' : i.mime_type === 'application/pdf' ? '📄' : '📎'; }
  tamano(b: number | null) {
    if (!b) return '';
    return b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`;
  }
  /** "hace 3 h", "hace 2 días": cuánto lleva esperando. */
  hace(f: string | null) {
    if (!f) return '';
    const min = Math.max(0, Math.round((Date.now() - new Date(f).getTime()) / 60000));
    if (min < 60) return min <= 1 ? 'hace un momento' : `hace ${min} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `hace ${h} h`;
    const d = Math.round(h / 24);
    return d === 1 ? 'hace 1 día' : `hace ${d} días`;
  }
  /** Más de 3 días esperando: se resalta. */
  atrasada(f: string) { return Date.now() - new Date(f).getTime() > 3 * 86_400_000; }
}

function normalizar(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}
