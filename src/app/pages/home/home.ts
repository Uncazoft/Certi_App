import { Component, OnInit, AfterViewInit, OnDestroy, ElementRef, HostListener, ViewChild, PLATFORM_ID, inject, signal } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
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
  styleUrl: './home.css',
  host: { '[attr.data-theme]': 'activeTheme()' }
})
export class HomeComponent implements OnInit, AfterViewInit, OnDestroy {
  private el: ElementRef<HTMLElement> = inject(ElementRef);
  private platformId = inject(PLATFORM_ID);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private landingSvc = inject(LandingContentService);
  private estandaresSvc = inject(EstandaresService);
  private pendingSvc = inject(PendingEstandarService);
  auth = inject(AuthService);

  @ViewChild(QuoteRequestFormComponent) private quoteForm?: QuoteRequestFormComponent;

  isScrolled = false;
  mobileMenuOpen = false;
  /** Tono activo del fondo según la sección visible en pantalla. */
  activeTheme = signal<'hero' | 'light' | 'white' | 'navy' | 'deep'>('hero');

  private scrollRafId: number | null = null;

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
    // Actualiza visibilidad y tema cuando llegan los bloques dinámicos desde la API.
    if (isPlatformBrowser(this.platformId)) {
      setTimeout(() => this.updateScrollEffects(), 40);
    }
  }

  ngAfterViewInit(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    this.el.nativeElement.classList.add('js-reveal');
    requestAnimationFrame(() => this.updateScrollEffects());
  }

  ngOnDestroy(): void {
    if (this.scrollRafId !== null) {
      cancelAnimationFrame(this.scrollRafId);
      this.scrollRafId = null;
    }
  }

  private scheduleScrollEffects(): void {
    if (!isPlatformBrowser(this.platformId) || this.scrollRafId !== null) return;
    this.scrollRafId = requestAnimationFrame(() => {
      this.scrollRafId = null;
      this.updateScrollEffects();
    });
  }

  private updateScrollEffects(): void {
    const root = this.el.nativeElement;
    const vh = window.innerHeight || 800;

    // 1. Determina qué sección ocupa el centro vertical de la pantalla y anima el fondo
    const triggerY = vh * 0.45;
    const sections = Array.from(root.querySelectorAll<HTMLElement>('[data-bg-theme]'));
    let chosen: HTMLElement | null = null;
    for (const sec of sections) {
      const rect = sec.getBoundingClientRect();
      if (rect.top <= triggerY && rect.bottom >= triggerY) {
        chosen = sec;
        break;
      }
    }
    if (!chosen && sections.length > 0) {
      chosen = sections.reduce((best, sec) => {
        const distBest = Math.abs(best.getBoundingClientRect().top - triggerY);
        const distSec = Math.abs(sec.getBoundingClientRect().top - triggerY);
        return distSec < distBest ? sec : best;
      });
    }
    const nextTheme = chosen?.dataset['bgTheme'] as 'hero' | 'light' | 'white' | 'navy' | 'deep' | undefined;
    if (nextTheme && nextTheme !== this.activeTheme()) {
      this.activeTheme.set(nextTheme);
      root.setAttribute('data-theme', nextTheme);
    }

    // 2. Revela suavemente los bloques que van entrando al viewport
    const revealLine = vh * 0.9;
    root.querySelectorAll<HTMLElement>('[data-reveal]:not(.is-visible)').forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.top <= revealLine && rect.bottom >= 0) {
        node.classList.add('is-visible');
      }
    });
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
  onWindowScroll() {
    this.isScrolled = window.scrollY > 50;
    this.scheduleScrollEffects();
  }

  @HostListener('window:resize', [])
  onWindowResize() {
    this.scheduleScrollEffects();
  }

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
