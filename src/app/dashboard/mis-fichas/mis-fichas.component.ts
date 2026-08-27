import { Component, inject, signal, OnInit, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../core/services/auth.service';
import { FichaRegistroService, FichaRegistro } from '../../core/services/ficha-registro.service';
import { PdfService } from '../../core/services/pdf.service';
import { Estandar } from '../../core/services/estandares.service';
import { EstandarPickerComponent } from '../../shared/estandar-picker/estandar-picker.component';
import { FichaRegistroPageComponent } from '../ficha-registro-page/ficha-registro-page.component';

type View = 'list' | 'pick-estandar' | 'form';

/**
 * "Mis Fichas" — reemplaza la antigua ficha de registro única de la cuenta.
 * El candidato puede tener varias fichas, una por cada estándar/certificación
 * que quiera tramitar: elige el estándar (buscador) y luego llena la ficha.
 */
@Component({
  selector: 'app-mis-fichas',
  standalone: true,
  imports: [CommonModule, EstandarPickerComponent, FichaRegistroPageComponent],
  templateUrl: './mis-fichas.component.html',
  styleUrl: './mis-fichas.component.css',
})
export class MisFichasComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly fichaSvc = inject(FichaRegistroService);
  private readonly pdfSvc = inject(PdfService);

  /** Emite cuando se guarda una ficha nueva exitosamente (para que el dashboard pueda refrescar/avisar). */
  fichaGuardada = output<void>();

  view = signal<View>('list');
  loading = signal(true);
  fichas = signal<FichaRegistro[]>([]);
  chosenEstandar = signal<Estandar | null>(null);
  downloadingId = signal<string | null>(null);

  async ngOnInit() {
    await this.loadFichas();
  }

  async loadFichas() {
    this.loading.set(true);
    this.fichas.set(await this.fichaSvc.listMine());
    this.loading.set(false);
  }

  openNueva() {
    this.chosenEstandar.set(null);
    this.view.set('pick-estandar');
  }

  onEstandarSelected(e: Estandar) {
    this.chosenEstandar.set(e);
    this.view.set('form');
  }

  backToList() {
    this.view.set('list');
    this.chosenEstandar.set(null);
  }

  async onFichaSaved() {
    this.view.set('list');
    this.chosenEstandar.set(null);
    await this.loadFichas();
    this.fichaGuardada.emit();
  }

  async verPdf(f: FichaRegistro) {
    const token = this.auth.getToken();
    if (!token) return;
    this.downloadingId.set(f.id);
    try {
      const url = await this.pdfSvc.getFichaRegistroBlobUrlByFichaId(f.id, token);
      window.open(url, '_blank');
    } catch {
      // silencioso: el usuario puede reintentar
    } finally {
      this.downloadingId.set(null);
    }
  }
}
