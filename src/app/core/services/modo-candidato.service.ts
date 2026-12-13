import { HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';

/**
 * Un evaluador también puede certificarse. Mientras está en su sección
 * "Mi certificación" el panel lo trata como candidato y se lo avisa al
 * servidor con `X-Actuar-Como: candidato` (conocer_serve/src/common/como-candidato.interceptor.ts).
 */
@Injectable({ providedIn: 'root' })
export class ModoCandidatoService {
  readonly activo = signal(false);
}

export const modoCandidatoInterceptor: HttpInterceptorFn = (req, next) =>
  inject(ModoCandidatoService).activo() && req.url.includes('/api/')
    ? next(req.clone({ setHeaders: { 'X-Actuar-Como': 'candidato' } }))
    : next(req);
