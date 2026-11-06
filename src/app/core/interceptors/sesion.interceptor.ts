import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

/** Código que el backend manda cuando el token ya no sirve (sesiones.service.ts). */
const SESION_INVALIDA = 'SESION_INVALIDA';
/** Código del modo mantenimiento (configuracion.service.ts del backend). */
const MANTENIMIENTO = 'MANTENIMIENTO';

/**
 * Si el backend dice que la sesión ya no es válida (cuenta desactivada, rol
 * cambiado, sesiones cerradas desde administración o token vencido), se borra
 * la sesión local y se vuelve al login con el motivo. Un 401 por "contraseña
 * incorrecta" no trae ese código y no cierra nada. Lo mismo con el modo
 * mantenimiento: a quien no es administrador se le saca con el aviso.
 */
export const sesionInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  return next(req).pipe(
    catchError((err: unknown) => {
      const codigo = err instanceof HttpErrorResponse ? err.error?.codigo : null;
      if (err instanceof HttpErrorResponse && ((err.status === 401 && codigo === SESION_INVALIDA) || (err.status === 503 && codigo === MANTENIMIENTO))
        && !req.url.includes('/auth/logout') && auth.getToken()) {
        auth.sesionCerrada(typeof err.error?.message === 'string' ? err.error.message : 'Tu sesión se cerró. Inicia sesión de nuevo.');
      }
      return throwError(() => err);
    }),
  );
};
