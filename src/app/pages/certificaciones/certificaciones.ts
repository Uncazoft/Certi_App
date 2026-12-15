import { Component, OnInit, AfterViewInit, OnDestroy, ElementRef, HostListener, PLATFORM_ID, inject, signal, computed } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { EstandaresService, Estandar } from '../../core/services/estandares.service';
import { PendingEstandarService } from '../../core/services/pending-estandar.service';
import { buildCategories, groupEstandares, CategoryGroup } from '../../shared/estandar-categories';
import { EstandarSignupModalComponent } from '../../shared/estandar-signup-modal/estandar-signup-modal.component';
import { EstandarInfoModalComponent } from '../../shared/estandar-signup-modal/estandar-info-modal.component';

/** Cantidad inicial de tarjetas visibles por categoría antes de desplegar todas. */
const INITIAL_VISIBLE_PER_CATEGORY = 5;

/** Catálogo público completo de certificaciones (visible sin sesión). */
@Component({
  selector: 'app-certificaciones',
  standalone: true,
  imports: [CommonModule, FormsModule, EstandarSignupModalComponent, EstandarInfoModalComponent],
  templateUrl: './certificaciones.html',
  styleUrl: './certificaciones.css',
  host: { '[attr.data-theme]': 'activeTheme()' },
})
export class CertificacionesComponent implements OnInit, AfterViewInit, OnDestroy {
  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly estandaresSvc = inject(EstandaresService);
  private readonly pendingSvc = inject(PendingEstandarService);
  auth = inject(AuthService);

  mobileMenuOpen = false;
  loading = signal(true);
  estandares = signal<Estandar[]>([]);
  searchQuery = signal('');
  selectedCategory = signal('TODAS');
  /** Categorías desplegadas para mostrar todas sus certificaciones. */
  expandedCategories = signal<ReadonlySet<string>>(new Set());
  /** Tono activo del fondo del catálogo que se anima suavemente al desplazarse. */
  activeTheme = signal<'light' | 'white'>('light');
  /** Estándar elegido por un visitante sin sesión — abre el aviso de registrarse / iniciar sesión. */
  selectedEstandar = signal<Estandar | null>(null);
  /** Estándar abierto en "Más información del curso". */
  infoEstandar = signal<Estandar | null>(null);
  notice = signal('');

  private scrollRafId: number | null = null;

  categories = computed(() => buildCategories(this.estandares()));
  groupedEstandares = computed(() =>
    groupEstandares(this.estandares(), this.searchQuery(), this.selectedCategory())
  );
  totalFilteredCount = computed(() =>
    this.groupedEstandares().reduce((acc, g) => acc + g.estandares.length, 0)
  );

  async ngOnInit() {
    // Filtros que vienen del inicio (?q=EC0217 o ?categoria=Educación)
    const params = this.route.snapshot.queryParamMap;
    this.searchQuery.set(params.get('q') ?? '');
    this.selectedCategory.set(params.get('categoria') ?? 'TODAS');
    this.estandares.set(await this.estandaresSvc.listPublic());
    this.loading.set(false);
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

  @HostListener('window:scroll', [])
  onWindowScroll() { this.scheduleScrollEffects(); }

  @HostListener('window:resize', [])
  onWindowResize() { this.scheduleScrollEffects(); }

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

    // Alterna suavemente el tono del lienzo claro entre categorías al desplazarse
    const triggerY = vh * 0.45;
    const groups = Array.from(root.querySelectorAll<HTMLElement>('.cat-group'));
    let activeIdx = 0;
    for (let i = 0; i < groups.length; i++) {
      const rect = groups[i].getBoundingClientRect();
      if (rect.top <= triggerY && rect.bottom >= triggerY) {
        activeIdx = i;
        break;
      }
    }
    const nextTheme: 'light' | 'white' = activeIdx % 2 === 0 ? 'light' : 'white';
    if (nextTheme !== this.activeTheme()) {
      this.activeTheme.set(nextTheme);
      root.setAttribute('data-theme', nextTheme);
    }

    // Aparición suave de bloques al desplazarse
    const revealLine = vh * 0.92;
    root.querySelectorAll<HTMLElement>('[data-reveal]:not(.is-visible)').forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.top <= revealLine && rect.bottom >= 0) {
        node.classList.add('is-visible');
      }
    });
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

  toggleMobileMenu() { this.mobileMenuOpen = !this.mobileMenuOpen; }
  closeMobileMenu() { this.mobileMenuOpen = false; }

  goToSection(section: string) {
    this.closeMobileMenu();
    this.router.navigate(['/'], { queryParams: { seccion: section } });
  }

  goToHome() {
    this.closeMobileMenu();
    this.router.navigate(['/']);
  }

  goToLogin() { this.router.navigate(['/login']); }
  goToRegister() { this.router.navigate(['/registro']); }
  goToDashboard() { this.router.navigate(['/dashboard']); }
  async logout() { await this.auth.logout(); }

  selectCategory(cat: string) {
    this.selectedCategory.set(cat);
    if (isPlatformBrowser(this.platformId)) {
      setTimeout(() => this.updateScrollEffects(), 20);
    }
  }

  resetFilters() {
    this.searchQuery.set('');
    this.selectedCategory.set('TODAS');
    this.expandedCategories.set(new Set());
    if (isPlatformBrowser(this.platformId)) {
      setTimeout(() => this.updateScrollEffects(), 20);
    }
  }

  onSelectEstandar(e: Estandar) {
    this.notice.set('');
    const result = this.pendingSvc.select(e);
    if (result === 'requires-auth') this.selectedEstandar.set(e);
    if (result === 'not-candidate') {
      this.notice.set('El registro a certificaciones está disponible solo para cuentas de candidato.');
    }
  }
}
