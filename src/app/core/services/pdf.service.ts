import { Injectable, inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { cartaSolicitudTemplate } from '../../features/forms/carta-solicitud.template';
import { fichaRegistroTemplate } from '../../features/forms/ficha-registro.template';
import { CartaSolicitudData, FichaRegistroData } from '../interfaces/pdf-data.interface';

/**
 * PdfService — Frontend
 *
 * La Ficha de Registro de usuario (ficha_registro_data) se genera en el
 * BACKEND (NestJS + pdfmake Node.js), evitando problemas de Web Workers,
 * VFS de fuentes y SSR de Angular.
 *
 * Los formularios de inscripción (EnrollmentForms: carta solicitud, ficha de
 * inscripción) se generan en el frontend con pdfmake porque no están ligados
 * al perfil del usuario — se pasan los datos directamente.
 *
 * Endpoints del backend:
 *   GET /api/pdf/ficha-registro/me          → PDF de la ficha propia
 *   GET /api/pdf/ficha-registro/:userId     → PDF de la ficha de otro usuario (admin)
 */
@Injectable({ providedIn: 'root' })
export class PdfService {
  private readonly http = inject(HttpClient);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly baseUrl = environment.apiUrl;

  // ──────────────────────────────────────────────────────────────────────────
  // Formularios de inscripción (pdfmake en el frontend)
  // ──────────────────────────────────────────────────────────────────────────

  /** Descarga la Carta de Solicitud de Interés (formulario de inscripción). */
  async downloadCartaSolicitud(data: Partial<CartaSolicitudData>, fileName = 'carta-solicitud'): Promise<void> {
    if (!this.isBrowser) return;
    const docDefinition = cartaSolicitudTemplate(data);
    await this.pdfMakeDownload(docDefinition, fileName);
  }

  /**
   * Descarga la Ficha de Registro de un formulario de inscripción
   * (EnrollmentForm — datos locales, no el perfil del usuario).
   * Para la ficha del perfil del usuario usa downloadMyFichaRegistro() o downloadFichaRegistroAdmin().
   */
  async downloadFichaRegistro(data: Partial<FichaRegistroData> | null, fileName = 'ficha-registro', token?: string | null, userId?: string | null): Promise<void> {
    if (!this.isBrowser) return;

    // Si hay token → usar backend (ficha del perfil de usuario en BD)
    if (token) {
      const url = userId
        ? `${this.baseUrl}/pdf/ficha-registro/${userId}`
        : `${this.baseUrl}/pdf/ficha-registro/me`;
      const blob = await this.fetchRawBlob(url, token);
      this.triggerDownload(blob, fileName);
      return;
    }

    // Sin token → generar localmente con pdfmake (datos de formulario de inscripción)
    if (data) {
      const docDefinition = fichaRegistroTemplate(data);
      await this.pdfMakeDownload(docDefinition, fileName);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Ficha de Registro de usuario (generada en el BACKEND)
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Obtiene la ficha de registro del propio usuario autenticado como blob URL
   * para usar en un <iframe>. El PDF se genera en el backend.
   *
   * Si se pasa _data = null y token, usa el endpoint del backend.
   * Firma compatible con el código existente del dashboard.
   */
  async getFichaRegistroBlobUrl(
    _data: Partial<FichaRegistroData> | null,
    token?: string | null,
    userId?: string | null,
  ): Promise<string> {
    if (!this.isBrowser) throw new Error('PDF preview only available in browser.');
    if (!token) throw new Error('Se requiere autenticación para generar el PDF.');

    const url = userId
      ? `${this.baseUrl}/pdf/ficha-registro/${userId}`
      : `${this.baseUrl}/pdf/ficha-registro/me`;

    const blob = await this.fetchRawBlob(url, token);
    return URL.createObjectURL(blob);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Helpers privados
  // ──────────────────────────────────────────────────────────────────────────

  /** Descarga un PDF usando pdfmake en el browser (para formularios de inscripción). */
  private async pdfMakeDownload(docDefinition: any, fileName: string): Promise<void> {
    // Importación dinámica para no bloquear el bundle inicial
    const pdfMakeModule = await import('pdfmake/build/pdfmake');
    const pdfFontsModule = await import('pdfmake/build/vfs_fonts');
    const pdfMake = (pdfMakeModule as any).default ?? pdfMakeModule;
    const pdfFonts = (pdfFontsModule as any).default ?? pdfFontsModule;
    pdfMake.vfs = pdfFonts?.pdfMake?.vfs ?? pdfFonts?.vfs ?? pdfFonts?.default?.pdfMake?.vfs;
    pdfMake.createPdf(docDefinition).download(`${fileName}.pdf`);
  }

  /** Obtiene el PDF del backend como Blob. */
  private async fetchRawBlob(url: string, token: string): Promise<Blob> {
    const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
    return firstValueFrom(this.http.get(url, { headers, responseType: 'blob' }));
  }

  /** Dispara la descarga de un Blob en el browser. */
  private triggerDownload(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
