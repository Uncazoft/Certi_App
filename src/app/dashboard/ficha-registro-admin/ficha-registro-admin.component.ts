import { Component, inject, signal, computed, effect, input, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../core/services/auth.service';
import { PdfService } from '../../core/services/pdf.service';
import {
  FichaRegistroService, FichaRegistroWithUser, FichaRegistroStatus,
} from '../../core/services/ficha-registro.service';
import { PdfPreviewDialogService } from '../../shared/pdf-preview-dialog/pdf-preview-dialog.service';

const STATUS_FILTERS: { value: FichaRegistroStatus | 'TODAS'; label: string }[] = [
  { value: 'TODAS',    label: 'Todas' },
  { value: 'enviada',  label: 'Enviadas' },
  { value: 'validada', label: 'Validadas' },
  { value: 'rechazada', label: 'Rechazadas' },
];

/**
 * Vista admin "Solicitudes de Ficha" — todas las fichas de registro
 * enviadas, con su estado. Una vez validada una ficha, el admin la agrupa
 * junto con otros candidatos del mismo estándar desde la pantalla "Grupos"
 * (→ botón "Formar Grupo"), que le asigna curso/grupo/evaluador.
 */
@Component({
  selector: 'app-ficha-registro-admin',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './ficha-registro-admin.component.html',
  styleUrl: './ficha-registro-admin.component.css',
})
export class FichaRegistroAdminComponent implements OnInit {
  private readonly svc = inject(FichaRegistroService);
  private readonly pdfSvc = inject(PdfService);
  private readonly pdfPreview = inject(PdfPreviewDialogService);
  private readonly auth = inject(AuthService);

  readonly statusFilters = STATUS_FILTERS;

  /** id de la ficha a resaltar/desplazar (viene de "Ver solicitud" en las notificaciones). */
  highlightId = input<string | null>(null);

  loading = signal(true);
  loadError = signal('');
  fichas = signal<FichaRegistroWithUser[]>([]);
  search = signal('');
  statusFilter = signal<FichaRegistroStatus | 'TODAS'>('TODAS');
  downloadingId = signal<string | null>(null);
  updatingId = signal<string | null>(null);
  highlighted = signal<string | null>(null);

  countEnviadas = computed(() => this.fichas().filter(f => f.status === 'enviada').length);
  countValidadas = computed(() => this.fichas().filter(f => f.status === 'validada').length);
  countRechazadas = computed(() => this.fichas().filter(f => f.status === 'rechazada').length);

  constructor() {
    // Cuando llega un highlightId (o cambian las fichas cargadas), nos
    // aseguramos de que los filtros no lo oculten, lo resaltamos y hacemos
    // scroll hasta su fila.
    effect(() => {
      const id = this.highlightId();
      const fichas = this.fichas();
      if (!id) return;
      if (!fichas.some(f => f.id === id)) return;

      this.statusFilter.set('TODAS');
      this.search.set('');
      this.highlighted.set(id);

      queueMicrotask(() => {
        document.getElementById('ficha-row-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      setTimeout(() => {
        if (this.highlighted() === id) this.highlighted.set(null);
      }, 4000);
    });
  }

  filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const status = this.statusFilter();
    return this.fichas().filter(f => {
      const matchesStatus = status === 'TODAS' || f.status === status;
      const matchesQuery = !q
        || (f.users?.full_name ?? '').toLowerCase().includes(q)
        || (f.users?.email ?? '').toLowerCase().includes(q)
        || f.estandar_codigo.toLowerCase().includes(q)
        || f.estandar_nombre.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  });

  async ngOnInit() {
    await this.load();
  }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      this.fichas.set(await this.svc.listAll());
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'No se pudieron cargar las fichas.');
    }
    this.loading.set(false);
  }

  async verPdf(f: FichaRegistroWithUser) {
    const token = this.auth.getToken();
    if (!token) return;
    this.downloadingId.set(f.id);
    try {
      const url = await this.pdfSvc.getFichaRegistroBlobUrlByFichaId(f.id, token);
      const name = f.users?.full_name ?? f.id;
      this.pdfPreview.open({
        title: `Ficha de Registro — ${f.users?.full_name ?? f.estandar_codigo}`,
        blobUrl: url,
        fileName: `ficha-registro_${name.replace(/\s+/g, '-').toLowerCase()}`,
      });
    } catch {
      // silencioso: el admin puede reintentar
    } finally {
      this.downloadingId.set(null);
    }
  }

  async changeStatus(f: FichaRegistroWithUser, status: 'validada' | 'rechazada', select?: HTMLSelectElement) {
    if (status === f.status) return;
    let motivo: string | undefined;
    if (status === 'rechazada') {
      // El candidato corrige su ficha a partir de este motivo.
      motivo = window.prompt('¿Qué debe corregir el candidato?')?.trim();
      if (!motivo) {
        if (select) select.value = f.status;
        return;
      }
    }
    this.updatingId.set(f.id);
    const ok = await this.svc.updateStatus(f.id, status, motivo);
    if (ok) {
      this.fichas.update(list => list.map(x => x.id === f.id ? { ...x, status, motivo_rechazo: motivo ?? null } : x));
    } else if (select) {
      select.value = f.status;
    }
    this.updatingId.set(null);
  }

  statusLabel(status: FichaRegistroStatus): string {
    return { borrador: 'Borrador', enviada: 'Enviada', validada: 'Validada', rechazada: 'Rechazada' }[status];
  }
}
