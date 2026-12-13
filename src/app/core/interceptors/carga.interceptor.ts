import { HttpContextToken, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { finalize } from 'rxjs';
import { CargaService } from '../services/carga.service';

/**
 * Peticiones que no deben mostrar el indicador de carga, p. ej. las que se
 * repiten solas en segundo plano. Uso: `new HttpContext().set(SIN_INDICADOR, true)`.
 */
export const SIN_INDICADOR = new HttpContextToken<boolean>(() => false);

/** Consultas periódicas que el usuario no inició (la campana revisa cada 30 s). */
export const EN_SEGUNDO_PLANO = [/\/notifications\/unread-count$/, /\/auth\/sesion$/];

export const cargaInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.context.get(SIN_INDICADOR) || EN_SEGUNDO_PLANO.some(r => r.test(req.url.split('?')[0]))) {
    return next(req);
  }
  const tipo = req.method === 'GET' || req.method === 'HEAD' ? 'leer' : req.body instanceof FormData ? 'subir' : 'guardar';
  const terminar = inject(CargaService).empezar(tipo);
  return next(req).pipe(finalize(terminar));
};
