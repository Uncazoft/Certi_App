import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { EstandaresService, Estandar } from '../../core/services/estandares.service';
import { PendingEstandarService } from '../../core/services/pending-estandar.service';
import { buildCategories, groupEstandares } from '../../shared/estandar-categories';
import { EstandarSignupModalComponent } from '../../shared/estandar-signup-modal/estandar-signup-modal.component';

/** Catálogo público completo de certificaciones (visible sin sesión). */
@Component({
  selector: 'app-certificaciones',
  standalone: true,
  imports: [FormsModule, RouterLink, EstandarSignupModalComponent],
  templateUrl: './certificaciones.html',
  styleUrl: './certificaciones.css',
})
export class CertificacionesComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly estandaresSvc = inject(EstandaresService);
  private readonly pendingSvc = inject(PendingEstandarService);
  auth = inject(AuthService);

  loading = signal(true);
  estandares = signal<Estandar[]>([]);
  searchQuery = signal('');
  selectedCategory = signal('TODAS');
  /** Estándar elegido por un visitante sin sesión — abre el aviso de registrarse / iniciar sesión. */
  selectedEstandar = signal<Estandar | null>(null);
  notice = signal('');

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
  }

  selectCategory(cat: string) { this.selectedCategory.set(cat); }

  resetFilters() {
    this.searchQuery.set('');
    this.selectedCategory.set('TODAS');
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
