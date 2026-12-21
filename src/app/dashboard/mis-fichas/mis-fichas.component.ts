import { nombrePdf } from '../../core/utils/nombre-pdf';
import { Component, inject, signal, computed, OnInit, output, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { FichaRegistroService, FichaRegistro, FichaRegistroStatus } from '../../core/services/ficha-registro.service';
import { PdfService } from '../../core/services/pdf.service';
import { PdfPreviewDialogService } from '../../shared/pdf-preview-dialog/pdf-preview-dialog.service';
import { EstandaresService, Estandar } from '../../core/services/estandares.service';
import { buildCategories, categoryOf, groupEstandares, resolveCategoryMeta, CategoryMeta, CategoryGroup } from '../../shared/estandar-categories';
import { FichaRegistroPageComponent } from '../ficha-registro-page/ficha-registro-page.component';
import { DocumentsService } from '../../core/services/documents.service';
import { AvisoDocumentosComponent } from '../../shared/aviso-documentos/aviso-documentos.component';

type TabView = 'estandares' | 'mis-fichas';

/** Cantidad inicial de tarjetas visibles por categoría antes de desplegar todas. */
const INITIAL_VISIBLE_PER_CATEGORY = 5;

@Component({
  selector: 'app-mis-fichas',
  standalone: true,
  imports: [CommonModule, FormsModule, FichaRegistroPageComponent, AvisoDocumentosComponent],
  templateUrl: './mis-fichas.component.html',
  styleUrl: './mis-fichas.component.css',
})
export class MisFichasComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly fichaSvc = inject(FichaRegistroService);
  private readonly estandaresSvc = inject(EstandaresService);
  private readonly pdfSvc = inject(PdfService);
  private readonly pdfPreview = inject(PdfPreviewDialogService);

  private readonly docsSvc = inject(DocumentsService);

  /** Pide abrir "Mis documentos" (desde el aviso de documentos obligatorios). */
  irDocumentos = output<void>();
  /** Sin INE, CURP o foto subidos no se abre el formulario de la ficha (el servidor tampoco la acepta). */
  faltanDocumentos = signal(false);
  /** Se intentó abrir una ficha sin los documentos: se resalta el aviso. */
  avisoResaltado = signal(false);

  /** Emite cuando se guarda una ficha nueva exitosamente */
  fichaGuardada = output<void>();

  /**
   * Estándar elegido desde el catálogo público (home) antes de iniciar sesión —
   * si viene, se abre directamente su Ficha de Registro al cargar.
   */
  initialEstandarId = input<string | null>(null);

  // 'catalog' muestra las cartas de estándares y mis fichas; 'form' abre la Ficha de Registro del estándar seleccionado
  viewMode = signal<'catalog' | 'form'>('catalog');
  activeTab = signal<TabView>('estandares');

  loading = signal(true);
  estandares = signal<Estandar[]>([]);
  fichas = signal<FichaRegistro[]>([]);
  chosenEstandar = signal<Estandar | null>(null);
  downloadingId = signal<string | null>(null);
  searchQuery = signal<string>('');
  selectedCategory = signal<string>('TODAS');
  /** Categorías desplegadas para mostrar todos sus estándares. */
  expandedCategories = signal<ReadonlySet<string>>(new Set());

  // Categorías presentes en los estándares cargados con sus conteos
  categories = computed(() => buildCategories(this.estandares()));

  // Estándares agrupados en secciones por categoría con filtros reactivos
  groupedEstandares = computed(() =>
    groupEstandares(this.estandares(), this.searchQuery(), this.selectedCategory())
  );

  totalFilteredCount = computed(() => {
    return this.groupedEstandares().reduce((acc, g) => acc + g.estandares.length, 0);
  });

  // Mapa rápido de fichas del usuario por estandar_id
  fichasByEstandarId = computed(() => {
    const map = new Map<string, FichaRegistro>();
    for (const f of this.fichas()) {
      map.set(f.estandar_id, f);
    }
    return map;
  });

  async ngOnInit() {
    await Promise.all([this.loadData(), this.revisarDocumentos()]);
    const initialId = this.initialEstandarId();
    if (initialId) {
      const e = this.estandares().find(x => x.id === initialId);
      if (e) this.onSelectEstandar(e);
    }
  }

  async loadData() {
    this.loading.set(true);
    try {
      const [estList, fichasList] = await Promise.all([
        this.estandaresSvc.list(),
        this.fichaSvc.listMine()
      ]);
      this.estandares.set(estList);
      this.fichas.set(fichasList);
    } catch (err) {
      console.error('Error cargando estándares o fichas:', err);
    } finally {
      this.loading.set(false);
    }
  }

  /** Datos con los que se precarga la ficha: la del estándar si existe; si no, la más reciente. */
  datosPrevios = computed<Record<string, any> | null>(() => {
    const e = this.chosenEstandar();
    if (!e) return null;
    return (this.fichasByEstandarId().get(e.id) ?? this.fichas()[0])?.form_data ?? null;
  });

  async revisarDocumentos() {
    try { this.faltanDocumentos.set((await this.docsSvc.requeridos()).falta_subir.length > 0); }
    catch { this.faltanDocumentos.set(false); }
  }

  onSelectEstandar(e: Estandar) {
    // Una ficha nueva (o una rechazada por corregir) pide antes los documentos obligatorios.
    const ficha = this.fichasByEstandarId().get(e.id);
    if (this.faltanDocumentos() && (!ficha || ficha.status === 'rechazada')) {
      this.avisoResaltado.set(true);
      setTimeout(() => document.querySelector('.mf-aviso-docs')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      setTimeout(() => this.avisoResaltado.set(false), 1600);
      return;
    }
    this.chosenEstandar.set(e);
    this.viewMode.set('form');
  }

  backToCatalog() {
    this.viewMode.set('catalog');
    this.chosenEstandar.set(null);
  }

  async onFichaSaved() {
    await this.loadData();
    this.fichaGuardada.emit();
  }

  async verPdf(f: FichaRegistro, event?: Event) {
    if (event) event.stopPropagation();
    const token = this.auth.getToken();
    if (!token) return;
    this.downloadingId.set(f.id);
    try {
      const url = await this.pdfSvc.getFichaRegistroBlobUrlByFichaId(f.id, token);
      this.pdfPreview.open({
        title: `Ficha de Registro — ${f.estandar_codigo}`,
        blobUrl: url,
        fileName: nombrePdf('Ficha de Registro', `${f.estandar_codigo ?? ''} ${f.estandar_nombre ?? ''}`),
      });
    } catch {
      // reintento disponible
    } finally {
      this.downloadingId.set(null);
    }
  }

  isExpanded(groupName: string): boolean {
    return this.searchQuery().trim().length > 0 || this.expandedCategories().has(groupName);
  }

  initialEstandares(group: CategoryGroup): Estandar[] {
    return this.searchQuery().trim().length > 0
      ? group.estandares
      : group.estandares.slice(0, INITIAL_VISIBLE_PER_CATEGORY);
  }

  extraEstandares(group: CategoryGroup): Estandar[] {
    return this.searchQuery().trim().length > 0
      ? []
      : group.estandares.slice(INITIAL_VISIBLE_PER_CATEGORY);
  }

  hiddenCount(group: CategoryGroup): number {
    return Math.max(0, group.estandares.length - INITIAL_VISIBLE_PER_CATEGORY);
  }

  toggleCategory(groupName: string): void {
    const next = new Set(this.expandedCategories());
    if (next.has(groupName)) {
      next.delete(groupName);
    } else {
      next.add(groupName);
    }
    this.expandedCategories.set(next);
  }

  selectCategory(cat: string) {
    this.selectedCategory.set(cat);
  }

  resetFilters() {
    this.searchQuery.set('');
    this.selectedCategory.set('TODAS');
    this.expandedCategories.set(new Set());
  }

  fichaCategoryName(f: FichaRegistro): string {
    const est = this.estandares().find(e => e.id === f.estandar_id || e.codigo === f.estandar_codigo);
    return est ? categoryOf(est) : 'Otros servicios';
  }

  fichaCategoryMeta(f: FichaRegistro): CategoryMeta {
    return resolveCategoryMeta(this.fichaCategoryName(f));
  }

  estandarCategoryMeta(e: Estandar | null): CategoryMeta {
    if (!e) return resolveCategoryMeta('');
    return resolveCategoryMeta(categoryOf(e));
  }

  fichaStatusLabel(status: FichaRegistroStatus | string): string {
    if (status === 'pendiente' || status === 'enviada') return 'Ficha en revisión';
    if (status === 'aprobada' || status === 'validada') return 'Ficha validada';
    if (status === 'rechazada') return 'Ficha observada';
    return 'Ficha en borrador';
  }

  fichaPillLabel(status: FichaRegistroStatus | string): string {
    if (status === 'pendiente' || status === 'enviada') return 'En Revisión';
    if (status === 'aprobada' || status === 'validada') return 'Validada';
    if (status === 'rechazada') return 'Observada';
    return 'Borrador';
  }
}
