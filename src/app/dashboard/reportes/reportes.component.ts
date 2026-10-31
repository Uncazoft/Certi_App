import { Component, computed, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ProcessPhoto, QuoteRequest, ReportsService, ReportSummary } from '../../core/services/reports.service';
import { ProcessWorkspaceComponent } from '../../shared/process-workspace/process-workspace.component';

type Seccion = 'indicadores' | 'evaluadores' | 'fotos' | 'cotizaciones';

/** Seguimiento administrativo: indicadores, evaluadores, informe gráfico y cotizaciones. */
@Component({
  selector: 'app-reportes',
  standalone: true,
  imports: [CommonModule, ProcessWorkspaceComponent],
  templateUrl: './reportes.component.html',
  styleUrl: './reportes.component.css',
})
export class ReportesComponent implements OnInit {
  private readonly svc = inject(ReportsService);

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

  quotesNuevas = computed(() => (this.quotes() ?? []).filter(q => q.status === 'nueva').length);

  async ngOnInit() {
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

  async toggleQuote(q: QuoteRequest) {
    const status = q.status === 'nueva' ? 'atendida' : 'nueva';
    if (await this.svc.setQuoteStatus(q.id, status)) {
      this.quotes.update(list => (list ?? []).map(x => x.id === q.id ? { ...x, status } : x));
    } else {
      this.feedback.set('No se pudo actualizar la solicitud.');
    }
  }

  onClosed() {
    this.selectedId.set(null);
    this.load();
  }
}
