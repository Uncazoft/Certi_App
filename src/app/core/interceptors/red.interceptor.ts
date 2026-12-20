import { HttpContextToken, HttpErrorResponse, HttpEventType, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { TimeoutError, catchError, retry, tap, throwError, timeout, timer } from 'rxjs';
import { EN_SEGUNDO_PLANO, SIN_INDICADOR } from './carga.interceptor';
import { ConectividadService, esperaConJitter } from '../services/conectividad.service';

/**
 * Tiempo máximo de una petición (ms). Por defecto: lecturas 20 s, guardados 30 s
 * y subidas de archivos 120 s. Para otro valor:
 * `new HttpContext().set(TIEMPO_MAXIMO, 60_000)`.
 */
export const TIEMPO_MAXIMO = new HttpContextToken<number | null>(() => null);
export const MS_LECTURA = 20_000;
export const MS_GUARDADO = 30_000;
export const MS_SUBIDA = 120_000;

/** Reintentos automáticos: solo lecturas (nunca guardados), 2 como máximo. */
export const REINTENTOS_LECTURA = 2;

/** ¿Vale la pena reintentar esta lectura? Solo fallas de red o del servidor, no errores de negocio. */
export function reintentable(err: unknown): boolean {
  if (err instanceof TimeoutError) return true;
  if (!(err instanceof HttpErrorResponse)) return false;
  return err.status === 0 || err.status === 502 || err.status === 504
    || (err.status === 503 && err.error?.codigo !== 'MANTENIMIENTO');
}

function enSegundoPlano(req: HttpRequest<unknown>) {
  return req.context.get(SIN_INDICADOR) || EN_SEGUNDO_PLANO.some(r => r.test(req.url.split('?')[0]));
}

export function tiempoMaximo(metodo: string, esArchivo: boolean, propio: number | null): number {
  if (propio) return propio;
  if (metodo === 'GET' || metodo === 'HEAD') return MS_LECTURA;
  return esArchivo ? MS_SUBIDA : MS_GUARDADO;
}

/**
 * Ninguna petición espera para siempre (y por eso el bloqueo de clics al guardar
 * siempre se libera). Al agotarse el tiempo, la petición se cancela y falla con
 * un 408 TIEMPO_AGOTADO. En un guardado eso NO significa que no se guardó: el
 * servidor pudo hacerlo y perderse la respuesta (caso F), y el mensaje lo dice.
 * Además, cada respuesta alimenta al administrador de conectividad.
 */
export const redInterceptor: HttpInterceptorFn = (req, next) => {
  const red = inject(ConectividadService);
  const lectura = req.method === 'GET' || req.method === 'HEAD';
  const ms = tiempoMaximo(req.method, req.body instanceof FormData, req.context.get(TIEMPO_MAXIMO));

  // Circuito abierto: las consultas de fondo (p. ej. la campana) no insisten
  // contra un servidor caído; la comprobación de salud decide cuándo volver.
  if (red.circuitoAbierto() && enSegundoPlano(req)) {
    return throwError(() => new HttpErrorResponse({ url: req.url, status: 0, statusText: 'Circuito abierto' }));
  }

  return next(req).pipe(
    timeout({ first: ms }),
    // Lecturas: hasta 2 reintentos con espera creciente (~1 s y ~2 s) y variación aleatoria.
    retry({
      count: lectura ? REINTENTOS_LECTURA : 0,
      delay: (err: unknown, n: number) => (reintentable(err) && (typeof navigator === 'undefined' || navigator.onLine)
        ? timer(Math.round(esperaConJitter(n - 1) / 5))
        : throwError(() => err)),
    }),
    tap(ev => { if (ev.type === HttpEventType.Response) red.reportarExito(); }),
    catchError((err: unknown) => {
      if (err instanceof TimeoutError) {
        const agotado = new HttpErrorResponse({
          url: req.url, status: 408, statusText: 'Tiempo agotado',
          error: {
            codigo: 'TIEMPO_AGOTADO',
            message: lectura
              ? 'El servidor tardó demasiado en responder. Intenta de nuevo en un momento.'
              : 'El servidor no confirmó a tiempo. Es posible que sí se haya guardado: revisa antes de volver a intentarlo.',
          },
        });
        red.reportarFallo(0, 'TIEMPO_AGOTADO');
        if (lectura && !enSegundoPlano(req)) red.reportarLecturaFallida();
        return throwError(() => agotado);
      }
      if (err instanceof HttpErrorResponse) {
        red.reportarFallo(err.status, err.error?.codigo);
        // Cualquier respuesta del servidor (aunque sea un error de negocio) prueba que hay conexión.
        if (err.status > 0 && err.status < 500) red.reportarExito();
        // Consulta de pantalla sin respuesta útil (no un 404/403 de negocio): avisar que puede faltar información.
        if (lectura && !enSegundoPlano(req) && (err.status === 0 || err.status >= 500) && err.error?.codigo !== 'MANTENIMIENTO') {
          red.reportarLecturaFallida();
        }
      }
      return throwError(() => err);
    }),
  );
};
