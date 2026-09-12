import { Component, inject, signal, computed, OnInit, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../core/services/auth.service';
import { FichaRegistroService, FichaRegistro } from '../../core/services/ficha-registro.service';
import { PdfService } from '../../core/services/pdf.service';
import { PdfPreviewDialogService } from '../../shared/pdf-preview-dialog/pdf-preview-dialog.service';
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
  private readonly pdfPreview = inject(PdfPreviewDialogService);

  /** Emite cuando se guarda una ficha nueva exitosamente (para que el dashboard pueda refrescar/avisar). */
  fichaGuardada = output<void>();

  view = signal<View>('list');
  loading = signal(true);
  fichas = signal<FichaRegistro[]>([]);
  chosenEstandar = signal<Estandar | null>(null);
  downloadingId = signal<string | null>(null);

  /**
   * Datos de la ficha más reciente del candidato (si ya tiene alguna), para
   * precargar una ficha nueva — todo excepto la firma, que siempre se vuelve
   * a capturar a mano.
   */
  datosPrevios = computed<Record<string, any> | null>(() => {
    const list = this.fichas();
    if (list.length === 0) return null;
    const latest = [...list].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))[0];
    const { firma, ...rest } = latest.form_data ?? {};
    return rest;
  });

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
      this.pdfPreview.open({
        title: `Ficha de Registro — ${f.estandar_codigo}`,
        blobUrl: url,
        fileName: `ficha-registro_${f.estandar_codigo.replace(/\s+/g, '-').toLowerCase()}`,
      });
    } catch {
      // silencioso: el usuario puede reintentar
    } finally {
      this.downloadingId.set(null);
    }
  }
}
