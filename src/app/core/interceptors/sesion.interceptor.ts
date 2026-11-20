import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

/** Código que el backend manda cuando el token ya no sirve (sesiones.service.ts). */
const SESION_INVALIDA = 'SESION_INVALIDA';
/** Código del modo mantenimiento (configuracion.service.ts del backend). */
const MANTENIMIENTO = 'MANTENIMIENTO';
/** Rutas de autenticación que nunca se reintentan con un token renovado. */
const SIN_RENOVAR = ['/auth/refresh', '/auth/login', '/auth/logout', '/auth/register'];

/**
 * El access token vence a los 15 min (JWT_EXPIRES_IN). Si el backend responde
 * 401 SESION_INVALIDA, primero se intenta renovar con el refresh token y se
 * repite la petición una vez. Solo si la renovación falla (refresh vencido,
 * sesiones cerradas desde administración, cuenta desactivada) se borra la
 * sesión local y se vuelve al login con el motivo. Un 401 por "contraseña
 * incorrecta" no trae ese código y no cierra nada. En modo mantenimiento, a
 * quien no es administrador se le saca con el aviso.
 */
export const sesionInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const cerrar = (err: HttpErrorResponse) => {
    auth.sesionCerrada(typeof err.error?.message === 'string' ? err.error.message : 'Tu sesión se cerró. Inicia sesión de nuevo.');
  };
  return next(req).pipe(
    catchError((err: unknown) => {
      // Con sesión local aunque aún no haya access token (p. ej. se abrió sin red).
      if (!(err instanceof HttpErrorResponse) || !auth.isAuthenticated()) return throwError(() => err);
      const codigo = err.error?.codigo;
      const rutaAuth = SIN_RENOVAR.some(r => req.url.includes(r));

      if (err.status === 401 && codigo === SESION_INVALIDA && !rutaAuth) {
        return from(auth.renovarSesion()).pipe(
          switchMap(token => {
            if (!token) { cerrar(err); return throwError(() => err); }
            // Reintento único con el token nuevo; si vuelve a fallar, se cierra.
            return next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })).pipe(
              catchError((err2: unknown) => {
                if (err2 instanceof HttpErrorResponse && err2.status === 401 && err2.error?.codigo === SESION_INVALIDA) cerrar(err2);
                return throwError(() => err2);
              }),
            );
          }),
        );
      }
      if (err.status === 503 && codigo === MANTENIMIENTO && !req.url.includes('/auth/logout')) cerrar(err);
      return throwError(() => err);
    }),
  );
};
