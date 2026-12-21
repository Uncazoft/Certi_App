import { nombrePdf } from '../../core/utils/nombre-pdf';
import { Component, inject, signal, computed, effect, input, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../core/services/auth.service';
import { PdfService } from '../../core/services/pdf.service';
import {
  FichaRegistroService, FichaRegistroWithUser, FichaRegistroStatus,
} from '../../core/services/ficha-registro.service';
import { EstandaresService, Estandar } from '../../core/services/estandares.service';
import { categoryOf, resolveCategoryMeta, CategoryMeta } from '../../shared/estandar-categories';
import { PdfPreviewDialogService } from '../../shared/pdf-preview-dialog/pdf-preview-dialog.service';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';

const STATUS_FILTERS: { value: FichaRegistroStatus | 'TODAS'; label: string }[] = [
  { value: 'TODAS', label: 'Todas' },
  { value: 'enviada', label: 'Enviadas' },
  { value: 'validada', label: 'Validadas' },
  { value: 'rechazada', label: 'Rechazadas' },
];

/**
 * Vista admin "Solicitudes de Ficha" — todas las fichas de registro
 * enviadas, con su estado y categoría de estándar.
 */
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
@Component({
  selector: 'app-ficha-registro-admin',
  standalone: true,
  imports: [PaginadorComponent, CommonModule],
  templateUrl: './ficha-registro-admin.component.html',
  styleUrl: './ficha-registro-admin.component.css',
})
export class FichaRegistroAdminComponent implements OnInit {
  private readonly dialogo = inject(ConfirmDialogService);
  readonly pag = paginar(() => this.filtered());
  private readonly svc = inject(FichaRegistroService);
  private readonly estandaresSvc = inject(EstandaresService);
  private readonly pdfSvc = inject(PdfService);
  private readonly pdfPreview = inject(PdfPreviewDialogService);
  private readonly auth = inject(AuthService);

  readonly statusFilters = STATUS_FILTERS;

  /** id de la ficha a resaltar/desplazar (viene de "Ver solicitud" en las notificaciones). */
  highlightId = input<string | null>(null);

  loading = signal(true);
  loadError = signal('');
  fichas = signal<FichaRegistroWithUser[]>([]);
  estandares = signal<Estandar[]>([]);
  search = signal('');
  statusFilter = signal<FichaRegistroStatus | 'TODAS'>('TODAS');
  categoryFilter = signal<string>('TODAS');
  downloadingId = signal<string | null>(null);
  updatingId = signal<string | null>(null);
  highlighted = signal<string | null>(null);

  countEnviadas = computed(() => this.fichas().filter(f => f.status === 'enviada').length);
  countValidadas = computed(() => this.fichas().filter(f => f.status === 'validada').length);
  countRechazadas = computed(() => this.fichas().filter(f => f.status === 'rechazada').length);

  /** Categorías presentes en las fichas recibidas con su color y conteo */
  fichaCategories = computed(() => {
    const counts = new Map<string, number>();
    for (const f of this.fichas()) {
      const cat = this.fichaCategoryName(f);
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count, meta: resolveCategoryMeta(name) }))
      .sort((a, b) => b.count - a.count);
  });

  constructor() {
    effect(() => {
      const id = this.highlightId();
      const fichas = this.fichas();
      if (!id) return;
      if (!fichas.some(f => f.id === id)) return;

      this.statusFilter.set('TODAS');
      this.categoryFilter.set('TODAS');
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
    const cat = this.categoryFilter();
    return this.fichas().filter(f => {
      const matchesStatus = status === 'TODAS' || f.status === status;
      const matchesCat = cat === 'TODAS' || this.fichaCategoryName(f) === cat;
      const matchesQuery = !q
        || (f.users?.full_name ?? '').toLowerCase().includes(q)
        || (f.users?.email ?? '').toLowerCase().includes(q)
        || f.estandar_codigo.toLowerCase().includes(q)
        || f.estandar_nombre.toLowerCase().includes(q);
      return matchesStatus && matchesCat && matchesQuery;
    });
  });

  async ngOnInit() {
    await this.load();
  }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      const [fichasList, estList] = await Promise.all([
        this.svc.listAll(),
        this.estandaresSvc.list(),
      ]);
      this.fichas.set(fichasList);
      this.estandares.set(estList);
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'No se pudieron cargar las fichas.');
    }
    this.loading.set(false);
  }

  fichaCategoryName(f: FichaRegistroWithUser): string {
    const est = this.estandares().find(e => e.id === f.estandar_id || e.codigo === f.estandar_codigo);
    return est ? categoryOf(est) : 'Otros servicios';
  }

  fichaCategoryMeta(f: FichaRegistroWithUser): CategoryMeta {
    return resolveCategoryMeta(this.fichaCategoryName(f));
  }

  async verPdf(f: FichaRegistroWithUser) {
    const token = this.auth.getToken();
    if (!token) return;
    this.downloadingId.set(f.id);
    try {
      const url = await this.pdfSvc.getFichaRegistroBlobUrlByFichaId(f.id, token);
      this.pdfPreview.open({
        title: `Ficha de Registro — ${f.users?.full_name ?? f.estandar_codigo}`,
        blobUrl: url,
        fileName: nombrePdf('Ficha de Registro', `${f.estandar_codigo ?? ''} ${f.estandar_nombre ?? ''}`, f.users?.full_name),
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
      motivo = (await this.dialogo.pedirTexto({ title: 'Rechazar ficha', message: '¿Qué debe corregir el candidato?', requerido: true, confirmText: 'Rechazar' })) ?? undefined;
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
