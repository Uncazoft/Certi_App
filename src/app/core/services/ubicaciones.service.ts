import { Injectable, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, catchError, map, of, tap } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { MEXICAN_STATES } from '../utils/curp.util';

export interface DatosCodigoPostal {
  cp: string;
  estado: string;
  municipio: string;
  ciudad: string | null;
  colonias: string[];
  fuente: 'sepomex' | 'local';
}

/** `datos` con el resultado; `no_existe` si Sepomex no conoce el CP; `sin_servicio` si no se pudo consultar. */
export type ResultadoCodigoPostal =
  | { estado: 'datos'; datos: DatosCodigoPostal }
  | { estado: 'no_existe' }
  | { estado: 'sin_servicio' };

const normalizar = (s: string) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Nombre del catálogo de la ficha para un estado oficial ("Coahuila de Zaragoza" → "Coahuila"), o null. */
export function entidadDelCatalogo(oficial: string): string | null {
  const b = normalizar(oficial);
  return MEXICAN_STATES.find(e => { const a = normalizar(e); return a === b || b.startsWith(`${a} de `); }) ?? null;
}

@Injectable({ providedIn: 'root' })
export class UbicacionesService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  /** Solo resultados definitivos: un fallo vuelve a consultarse. */
  private readonly cache = new Map<string, ResultadoCodigoPostal>();

  consultarCp(cp: string): Observable<ResultadoCodigoPostal> {
    const enCache = this.cache.get(cp);
    if (enCache) return of(enCache);
    return this.api.get<{ data: DatosCodigoPostal }>(`/ubicaciones/cp/${cp}`, this.auth.getToken()).pipe(
      map((r): ResultadoCodigoPostal => ({ estado: 'datos', datos: r.data })),
      catchError((err: HttpErrorResponse) => of<ResultadoCodigoPostal>(err.status === 404 ? { estado: 'no_existe' } : { estado: 'sin_servicio' })),
      tap(r => { if (r.estado === 'no_existe' || (r.estado === 'datos' && r.datos.fuente === 'sepomex')) this.cache.set(cp, r); }),
    );
  }
}
