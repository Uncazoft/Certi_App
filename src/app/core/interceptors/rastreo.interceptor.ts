import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { catchError, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { nuevoId } from '../utils/ids';

/** Id de la petición (los primeros 8 caracteres son el "código" que ve el usuario). */
export const nuevoIdPeticion = nuevoId;

/**
 * Cada petición a la API lleva X-Request-Id: el servidor lo registra con el
 * resultado. Si falla, el id viaja en el error (`error.idPeticion`) para que el
 * mensaje lo muestre y el usuario pueda reportarlo (apiErrorMessage).
 */
export const rastreoInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(environment.apiUrl) && !req.url.startsWith('/api')) return next(req);
  const id = req.headers.get('X-Request-Id') ?? nuevoIdPeticion();
  return next(req.headers.has('X-Request-Id') ? req : req.clone({ setHeaders: { 'X-Request-Id': id } })).pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse)) return throwError(() => err);
      const cuerpo = err.error;
      // Solo cuerpos JSON (objeto o vacío); un Blob o texto se deja tal cual.
      if (cuerpo !== null && cuerpo !== undefined && (typeof cuerpo !== 'object' || cuerpo instanceof Blob)) return throwError(() => err);
      const idPeticion = (cuerpo as { idPeticion?: string } | null)?.idPeticion ?? err.headers?.get('X-Request-Id') ?? id;
      return throwError(() => new HttpErrorResponse({
        error: { ...(cuerpo ?? {}), idPeticion }, headers: err.headers, status: err.status, statusText: err.statusText, url: err.url ?? undefined,
      }));
    }),
  );
};
