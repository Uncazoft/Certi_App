import { HttpErrorResponse, HttpEventType, HttpInterceptorFn, HttpRequest, HttpHandlerFn } from '@angular/common/http';
import { catchError, tap, throwError } from 'rxjs';
import { INTENTO, Intento } from '../services/intentos';
import { esFallaDeRed } from '../utils/api-error';

/** ¿El envío quedó sin respuesta segura? Entonces la clave se conserva para reintentar. */
function sinRespuestaSegura(err: unknown): boolean {
  return esFallaDeRed(err)
    || (err instanceof HttpErrorResponse && err.status === 409 && err.error?.codigo === 'OPERACION_EN_CURSO')
    || (err instanceof HttpErrorResponse && (err.status === 502 || err.status === 503 || err.status === 504));
}

function enviar(req: HttpRequest<unknown>, next: HttpHandlerFn, intento: Intento) {
  return next(req.clone({ setHeaders: { 'Idempotency-Key': intento.tomar() } })).pipe(
    tap(ev => { if (ev.type === HttpEventType.Response) intento.terminar(); }),
  );
}

/**
 * Pone la cabecera Idempotency-Key en las operaciones que la piden (contexto
 * INTENTO). Si el servidor dice que los datos cambiaron respecto al intento
 * anterior (422 IDEMPOTENCIA_DISTINTA), se envía una sola vez más con clave nueva.
 */
export const idempotenciaInterceptor: HttpInterceptorFn = (req, next) => {
  const intento = req.context.get(INTENTO);
  if (!intento || req.method === 'GET' || req.method === 'HEAD') return next(req);
  const fallo = (err: unknown) => {
    if (!sinRespuestaSegura(err)) intento.terminar();
    return throwError(() => err);
  };
  return enviar(req, next, intento).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse && err.status === 422 && err.error?.codigo === 'IDEMPOTENCIA_DISTINTA') {
        intento.renovar();
        return enviar(req, next, intento).pipe(catchError(fallo));
      }
      return fallo(err);
    }),
  );
};
