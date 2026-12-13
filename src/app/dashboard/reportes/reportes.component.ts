import { Component, computed, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { EvaluadorResumen, ProcessPhoto, QuoteRequest, ReportsService, ReportSummary } from '../../core/services/reports.service';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';

type Seccion = 'indicadores' | 'evaluadores' | 'fotos' | 'cotizaciones';
type EvalFiltro = 'todos' | 'activos' | 'inactivos' | 'pendientes';
type QuoteFiltro = 'todas' | 'nueva' | 'atendida';

/** Seguimiento administrativo: indicadores, evaluadores, informe gráfico y cotizaciones. */
import { PanelLayoutService } from '../../core/services/panel-layout.service';
import { AuthService } from '../../core/services/auth.service';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';
import { ConfiguracionService, MARCAS } from '../../core/services/configuracion.service';
@Component({
  selector: 'app-reportes',
  standalone: true,
  imports: [PaginadorComponent, CommonModule, ProcessWorkspaceComponent],
  templateUrl: './reportes.component.html',
  styleUrl: './reportes.component.css',
})
export class ReportesComponent implements OnInit {
  readonly pagIncompletos = paginar(() => this.filteredIncompletos());
  readonly pagEvaluadores = paginar(() => this.filteredEvaluadores());
  readonly pagFotos = paginar(() => this.filteredPhotos());
  readonly pagCotizaciones = paginar(() => this.filteredQuotes());
  /** Expediente abierto en la URL (?exp=) para restaurarlo al recargar. */
  private readonly panel = inject(PanelLayoutService);
  private readonly svc = inject(ReportsService);
  /** El Super Admin ve la visión global y no las tablas operativas (esas las atiende el Admin). */
  readonly esSuper = inject(AuthService).isSuperAdmin;
  private readonly config = inject(ConfiguracionService);
  maxMes = computed(() => Math.max(1, ...(this.summary()?.global?.porMes ?? []).flatMap(m => [m.iniciados, m.concluidos])));
  maxEmbudo = computed(() => Math.max(1, ...(this.summary()?.global?.embudo ?? []).map(e => e.total)));
  nombreMes(m: string) {
    const [a, n] = m.split('-').map(Number);
    return new Date(a, n - 1, 1).toLocaleDateString('es-MX', { month: 'short', year: '2-digit' });
  }

  loading = signal(true);
  error = signal('');
  feedback = signal('');
  summary = signal<ReportSummary | null>(null);
  seccion = signal<Seccion>('indicadores');
  photos = signal<ProcessPhoto[] | null>(null);
  quotes = signal<QuoteRequest[] | null>(null);
  downloading = signal(false);
  /** Expediente abierto desde la lista de incompletos. */
  selectedId = signal<string | null>(null);
  /** Foto abierta en vista ampliada (lightbox). */
  selectedPhoto = signal<ProcessPhoto | null>(null);
  /** Evaluador seleccionado para ver el detalle completo de sus estándares vigentes. */
  selectedEvaluator = signal<EvaluadorResumen | null>(null);
  evalModalStdQuery = signal('');

  /** Filtros y búsquedas rápidas para facilitar la lectura al administrador. */
  incompletosQuery = signal('');
  evalQuery = signal('');
  evalFiltro = signal<EvalFiltro>('todos');
  photoQuery = signal('');
  quoteQuery = signal('');
  quoteFiltro = signal<QuoteFiltro>('todas');

  quotesNuevas = computed(() => (this.quotes() ?? []).filter(q => q.status === 'nueva').length);
  quotesAtendidas = computed(() => (this.quotes() ?? []).filter(q => q.status === 'atendida').length);

  evaluadoresActivosCount = computed(() => (this.summary()?.evaluadores ?? []).filter(e => e.activo).length);
  evaluadoresConDocsPendientesCount = computed(() =>
    (this.summary()?.evaluadores ?? []).filter(e => e.documentos_pendientes > 0).length
  );
  totalProcesosActivosEval = computed(() =>
    (this.summary()?.evaluadores ?? []).reduce((acc, e) => acc + (e.procesos_activos || 0), 0)
  );

  filteredIncompletos = computed(() => {
    const list = this.summary()?.expedientes_incompletos ?? [];
    const q = this.incompletosQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      e =>
        e.folio.toLowerCase().includes(q) ||
        e.candidato.toLowerCase().includes(q) ||
        e.estandar.toLowerCase().includes(q) ||
        e.evaluador.toLowerCase().includes(q) ||
        e.faltantes.some(f => f.toLowerCase().includes(q))
    );
  });

  filteredEvaluadores = computed(() => {
    const list = this.summary()?.evaluadores ?? [];
    const filtro = this.evalFiltro();
    const q = this.evalQuery().trim().toLowerCase();

    return list.filter(e => {
      if (filtro === 'activos' && !e.activo) return false;
      if (filtro === 'inactivos' && e.activo) return false;
      if (filtro === 'pendientes' && e.documentos_pendientes <= 0) return false;

      if (!q) return true;
      return (
        e.nombre.toLowerCase().includes(q) ||
        e.correo.toLowerCase().includes(q) ||
        (e.telefono ?? '').toLowerCase().includes(q) ||
        e.estandares.some(st => st.toLowerCase().includes(q))
      );
    });
  });

  filteredModalEstandares = computed(() => {
    const ev = this.selectedEvaluator();
    if (!ev) return [];
    const q = this.evalModalStdQuery().trim().toLowerCase();
    if (!q) return ev.estandares;
    return ev.estandares.filter(st => st.toLowerCase().includes(q));
  });

  filteredPhotos = computed(() => {
    const list = this.photos() ?? [];
    const q = this.photoQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      f =>
        f.candidato.toLowerCase().includes(q) ||
        f.estandar.toLowerCase().includes(q) ||
        f.folio.toLowerCase().includes(q) ||
        (f.descripcion ?? '').toLowerCase().includes(q)
    );
  });

  filteredQuotes = computed(() => {
    const list = this.quotes() ?? [];
    const filtro = this.quoteFiltro();
    const q = this.quoteQuery().trim().toLowerCase();

    return list.filter(item => {
      if (filtro !== 'todas' && item.status !== filtro) return false;
      if (!q) return true;
      return (
        item.nombre.toLowerCase().includes(q) ||
        item.correo.toLowerCase().includes(q) ||
        (item.telefono ?? '').toLowerCase().includes(q) ||
        (item.organizacion ?? '').toLowerCase().includes(q) ||
        (item.estandar ?? '').toLowerCase().includes(q) ||
        (item.mensaje ?? '').toLowerCase().includes(q)
      );
    });
  });

  async ngOnInit() {
    const exp = this.panel.expedienteEnUrl();
    if (exp) { this.selectedId.set(exp); }
    await this.load();
    this.quotes.set(await this.svc.quoteRequests());
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try { this.summary.set(await this.svc.summary()); }
    catch { this.error.set('No se pudieron cargar los indicadores.'); }
    this.loading.set(false);
  }

  async open(s: Seccion) {
    this.seccion.set(s);
    if (s === 'fotos' && this.photos() === null) this.photos.set(await this.svc.photos());
  }

  async downloadCsv() {
    this.downloading.set(true);
    this.feedback.set(await this.svc.downloadCsv() ? '' : 'No se pudo descargar el informe.');
    this.downloading.set(false);
  }

  /** Saludo listo para responder la solicitud; el Admin lo ajusta antes de enviarlo. */
  private saludo(q: QuoteRequest) {
    const firma = MARCAS[this.config.publica()?.app.marca ?? 'baikal'].nombre;
    const estandar = q.estandar && q.estandar !== 'Aún no lo sé' ? `el estándar ${q.estandar}` : 'la certificación que necesitan';
    return `Hola ${q.nombre}:\n\nGracias por contactar a ${firma}. Recibimos tu solicitud de cotización para ${q.participantes ?? 'tus'} persona(s)`
      + `${q.organizacion ? ` de ${q.organizacion}` : ''} en ${estandar}.\n\n`;
  }

  correoRespuesta(q: QuoteRequest) {
    const asunto = `Cotización${q.estandar && q.estandar !== 'Aún no lo sé' ? ` ${q.estandar}` : ''}`;
    return `mailto:${q.correo}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(this.saludo(q) + 'Saludos.')}`;
  }

  /** Enlace de WhatsApp; los números de 10 dígitos se toman como de México (+52). */
  whatsapp(q: QuoteRequest): string | null {
    const d = (q.telefono ?? '').replace(/\D/g, '');
    const numero = d.length === 10 ? `52${d}` : d.length >= 11 && d.length <= 15 ? d : null;
    return numero ? `https://wa.me/${numero}?text=${encodeURIComponent(this.saludo(q))}` : null;
  }

  async toggleQuote(q: QuoteRequest) {
    const status = q.status === 'nueva' ? 'atendida' : 'nueva';
    if (await this.svc.setQuoteStatus(q.id, status)) {
      this.quotes.update(list => (list ?? []).map(x => x.id === q.id ? { ...x, status } : x));
    } else {
      this.feedback.set('No se pudo actualizar la solicitud.');
    }
  }

  openEvaluatorStandards(ev: EvaluadorResumen) {
    this.evalModalStdQuery.set('');
    this.selectedEvaluator.set(ev);
  }

  closeEvaluatorStandards() {
    this.selectedEvaluator.set(null);
    this.evalModalStdQuery.set('');
  }

  onClosed() {
    this.selectedId.set(null);
    this.load();
  }

  /** Calcula el porcentaje sobre escala máxima 4.0 para barras de satisfacción. */
  scorePercent(val: number | null | undefined): number {
    if (val === null || val === undefined || isNaN(val)) return 0;
    return Math.max(0, Math.min(100, Math.round((val / 4) * 100)));
  }

  /** Obtiene iniciales de un nombre para el avatar visual. */
  initials(name: string | null | undefined): string {
    if (!name) return 'EV';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'EV';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
}
