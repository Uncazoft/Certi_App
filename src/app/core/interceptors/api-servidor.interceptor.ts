import { HttpInterceptorFn } from '@angular/common/http';
import { PLATFORM_ID, inject } from '@angular/core';
import { isPlatformServer } from '@angular/common';

/**
 * Front y back en el mismo sistema: en el navegador la API es "/api" del mismo
 * dominio. En el servidor (SSR y prerender del build) no hay dominio al que
 * referirse, así que esas llamadas van al backend por su puerto local.
 * API_INTERNA permite otra dirección (p. ej. si el backend corre aparte).
 */
export const apiServidorInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api') || !isPlatformServer(inject(PLATFORM_ID))) return next(req);
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const base = env['API_INTERNA'] ?? `http://127.0.0.1:${env['PORT'] ?? 3000}`;
  return next(req.clone({ url: base + req.url }));
};
