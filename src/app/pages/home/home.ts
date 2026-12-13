import { Component, OnInit, HostListener, ViewChild, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { QuoteRequestFormComponent } from './quote-request-form.component';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { LandingContentService, LandingContent, DEFAULT_LANDING_CONTENT } from '../../core/services/landing-content.service';
import { EstandaresService, Estandar } from '../../core/services/estandares.service';
import { PendingEstandarService } from '../../core/services/pending-estandar.service';
import { buildCategories, categoryOf, resolveCategoryMeta, CategoryMeta } from '../../shared/estandar-categories';
import { EstandarSignupModalComponent } from '../../shared/estandar-signup-modal/estandar-signup-modal.component';
import { EstandarInfoModalComponent } from '../../shared/estandar-signup-modal/estandar-info-modal.component';
import { AliadosComponent } from '../../shared/aliados/aliados.component';

/** Cuántas certificaciones se muestran como muestra en el inicio; el resto en /certificaciones. */
const FEATURED_COUNT = 6;

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, EstandarSignupModalComponent, EstandarInfoModalComponent, QuoteRequestFormComponent, AliadosComponent],
  templateUrl: './home.html',
  styleUrl: './home.css'
})
export class HomeComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private landingSvc = inject(LandingContentService);
  private estandaresSvc = inject(EstandaresService);
  private pendingSvc = inject(PendingEstandarService);
  auth = inject(AuthService);

  @ViewChild(QuoteRequestFormComponent) private quoteForm?: QuoteRequestFormComponent;

  isScrolled = false;
  mobileMenuOpen = false;

  /** Contenido del landing — editable desde el panel de Super Admin (WordPress-style, low-code). */
  content: LandingContent = DEFAULT_LANDING_CONTENT;

  /** Muestra de certificaciones reales (una por categoría primero) — "Ver todas" lleva al catálogo completo. */
  featured = signal<Estandar[]>([]);
  /** Categorías reales de los estándares (con conteo) — llevan al buscador filtrado. */
  categories = signal<ReturnType<typeof buildCategories>>([]);
  totalEstandares = signal(0);
  /** Certificación elegida sin sesión — abre el aviso de registrarse / iniciar sesión. */
  selectedEstandar = signal<Estandar | null>(null);
  /** Estándar abierto en "Más información del curso". */
  infoEstandar = signal<Estandar | null>(null);
  featuredNotice = signal('');

  async ngOnInit(): Promise<void> {
    const [content] = await Promise.all([this.landingSvc.getContent(), this.loadFeatured()]);
    this.content = content;
    const sec = this.route.snapshot.queryParamMap.get('seccion') || this.route.snapshot.fragment;
    if (sec) {
      setTimeout(() => {
        if (sec === 'cotizacion') {
          this.openQuote();
        } else {
          this.scrollTo(sec);
        }
      }, 120);
    }
  }

  private async loadFeatured() {
    const all = await this.estandaresSvc.listPublic();
    this.totalEstandares.set(all.length);
    this.categories.set(buildCategories(all));
    // Reparte la muestra entre categorías para que se vea variedad.
    const byCategory = new Map<string, Estandar[]>();
    for (const e of all) {
      const cat = categoryOf(e);
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat)!.push(e);
    }
    const queues = [...byCategory.values()];
    const picked: Estandar[] = [];
    while (picked.length < FEATURED_COUNT && queues.some(q => q.length)) {
      for (const q of queues) {
        const next = q.shift();
        if (next && picked.length < FEATURED_COUNT) picked.push(next);
      }
    }
    this.featured.set(picked);
  }

  onSelectEstandar(e: Estandar) {
    this.featuredNotice.set('');
    const result = this.pendingSvc.select(e);
    if (result === 'requires-auth') this.selectedEstandar.set(e);
    if (result === 'not-candidate') {
      this.featuredNotice.set('El registro a certificaciones está disponible solo para cuentas de candidato.');
    }
  }

  goToCatalog(queryParams: { categoria?: string; q?: string } = {}) {
    this.router.navigate(['/certificaciones'], { queryParams });
  }

  /** Buscador del hero — lleva al catálogo completo con la búsqueda aplicada. */
  searchCatalog(query: string) {
    const q = query.trim();
    this.goToCatalog(q ? { q } : {});
  }

  itemColor(title: string, fallback?: string): string {
    const meta = resolveCategoryMeta(title);
    return meta.colorClass !== 'cat-theme-slate' ? meta.color : (fallback || meta.color);
  }
  metaOf(e: Estandar): CategoryMeta {
    return resolveCategoryMeta(categoryOf(e));
  }

  categoryLabel(e: Estandar): string {
    return categoryOf(e);
  }

  /** Convierte el índice del paso (0-based) al formato "01", "02", etc. usado en la UI. */
  stepNumber(index: number): string {
    return String(index + 1).padStart(2, '0');
  }

  @HostListener('window:scroll', [])
  onWindowScroll() { this.isScrolled = window.scrollY > 50; }

  toggleMobileMenu() { this.mobileMenuOpen = !this.mobileMenuOpen; }
  closeMobileMenu() { this.mobileMenuOpen = false; }

  scrollTo(section: string) {
    document.getElementById(section)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.closeMobileMenu();
  }

  /** Accesos del menú y del hero a la solicitud de cotización. */
  openQuote() {
    void this.quoteForm?.abrir();
    this.scrollTo('cotizacion');
  }

  goToLogin() { this.router.navigate(['/login']); }
  goToRegister() { this.router.navigate(['/registro']); }
  goToDashboard() { this.router.navigate(['/dashboard']); }
  async logout() { await this.auth.logout(); }
}
