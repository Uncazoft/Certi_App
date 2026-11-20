import { ErrorHandler, Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { environment } from '../../environments/environment';

/** Por carga de página: suficiente para enterarse sin inundar el servidor. */
const MAX_REPORTES = 5;

/**
 * Además de mostrarlos en la consola, los errores de JavaScript del navegador
 * se reportan al servidor (POST /api/errores-cliente), que los registra. Los
 * errores HTTP no: el servidor ya los conoce por su X-Request-Id. Sin datos del
 * usuario: solo mensaje, pila y ruta de la pantalla.
 */
@Injectable()
export class ReporteDeErrores extends ErrorHandler {
  private readonly navegador = isPlatformBrowser(inject(PLATFORM_ID));
  private enviados = 0;
  private vistos = new Set<string>();

  override handleError(error: unknown): void {
    super.handleError(error);
    if (!this.navegador || error instanceof HttpErrorResponse) return;
    const e = error instanceof Error ? error : new Error(String(error));
    const firma = `${e.name}: ${e.message}`.slice(0, 500);
    if (this.enviados >= MAX_REPORTES || this.vistos.has(firma)) return;
    this.vistos.add(firma);
    this.enviados++;
    try {
      // fetch directo (no HttpClient): un fallo aquí no debe volver a pasar por los interceptores.
      void fetch(`${environment.apiUrl}/errores-cliente`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mensaje: firma, pila: (e.stack ?? '').slice(0, 4000), ruta: location.pathname.slice(0, 300) }),
        keepalive: true,
      }).catch(() => undefined);
    } catch { /* sin red: no hay a quién avisar */ }
  }
}
