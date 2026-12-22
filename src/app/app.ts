import { Component, HostListener, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ConfirmDialogComponent } from './shared/confirm-dialog/confirm-dialog.component';
import { PdfPreviewDialogComponent } from './shared/pdf-preview-dialog/pdf-preview-dialog.component';
import { CargaGlobalComponent } from './shared/carga-global/carga-global.component';
import { EstadoRedComponent } from './shared/estado-red/estado-red.component';
import { NuevaVersionComponent } from './shared/nueva-version/nueva-version.component';
import { SeoService } from './core/services/seo.service';
import { InstalacionService } from './core/services/instalacion.service';
import { ConfiguracionService } from './core/services/configuracion.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, ConfirmDialogComponent, PdfPreviewDialogComponent, CargaGlobalComponent, EstadoRedComponent, NuevaVersionComponent],
  template: '<router-outlet></router-outlet><app-confirm-dialog></app-confirm-dialog><app-pdf-preview-dialog></app-pdf-preview-dialog><app-carga-global></app-carga-global><app-estado-red></app-estado-red><app-nueva-version></app-nueva-version>',
  styles: [':host { display: block; }']
})
export class App {
  title = 'LAndingpage';

  constructor() {
    inject(SeoService).iniciar();
    // Desde el arranque: el aviso de "se puede instalar" llega una sola vez al cargar.
    inject(InstalacionService);
    // Nombre de la app para iPhone (marca elegida por el super admin).
    void inject(ConfiguracionService).cargarPublica();
  }

  /**
   * Botón "Más" de las tablas en modo tarjeta (data-alternar-fila): abre o
   * cierra la fila ahí mismo. Un solo escuchador para todas las tablas.
   */
  @HostListener('document:click', ['$event'])
  alternarFila(e: MouseEvent) {
    const boton = (e.target as Element | null)?.closest?.('[data-alternar-fila]');
    const fila = boton?.closest('tr');
    if (!boton || !fila) return;
    boton.setAttribute('aria-expanded', String(fila.classList.toggle('abierta')));
  }
}
