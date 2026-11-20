import {
  BadRequestException, CallHandler, ConflictException, ExecutionContext, HttpException, Injectable, Logger,
  NestInterceptor, UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { Observable, catchError, from, mergeMap, of, throwError } from 'rxjs';
import { SupabaseService } from '../supabase/supabase.service';

type Fila = {
  clave: string; user_id: string | null; huella: string; estado: 'procesando' | 'completada';
  status_code: number | null; respuesta: unknown; creado_at: string; expira_at: string;
};

/** Una operación "procesando" por más de esto se da por abandonada (el servidor se reinició a la mitad). */
export const MS_ABANDONADA = 2 * 60_000;
const CLAVE_VALIDA = /^[A-Za-z0-9_-]{16,100}$/;

/** Huella de la operación: la misma clave con otro método, ruta o cuerpo es otra operación. */
export function huellaDe(metodo: string, ruta: string, cuerpo: unknown): string {
  return createHash('sha256').update(`${metodo} ${ruta} ${JSON.stringify(cuerpo ?? {})}`).digest('hex');
}

/**
 * Qué hacer con una clave que ya existe: repetir la respuesta guardada, avisar
 * que sigue en curso, rechazarla (se usó para otra operación o por otro
 * usuario) o ejecutar de nuevo (caducó o quedó abandonada).
 */
export function decidir(fila: Fila, usuario: string | null, huella: string, ahora = Date.now()):
  'repetir' | 'en_curso' | 'distinta' | 'reintentar' {
  if (Date.parse(fila.expira_at) < ahora) return 'reintentar';
  if (fila.user_id !== usuario || fila.huella !== huella) return 'distinta';
  if (fila.estado === 'completada') return 'repetir';
  return ahora - Date.parse(fila.creado_at) > MS_ABANDONADA ? 'reintentar' : 'en_curso';
}

/**
 * Idempotencia de escrituras (POST/PUT/PATCH/DELETE con cabecera Idempotency-Key):
 *  - primera vez: se reserva la clave, se ejecuta y se guarda el resultado;
 *  - misma clave y mismos datos ya completada: se devuelve el mismo resultado
 *    sin ejecutar otra vez (cabecera Idempotent-Replay: true);
 *  - todavía en curso: 409 OPERACION_EN_CURSO (no se ejecuta dos veces);
 *  - misma clave con otros datos: 422 IDEMPOTENCIA_DISTINTA.
 * Los errores de negocio (4xx) se guardan como resultado; los 5xx y las caídas
 * liberan la clave para poder reintentar. Sin cabecera, todo sigue igual.
 * Si la tabla aún no existe (migración sin correr), no estorba: se ejecuta normal.
 * Limitación: en subidas de archivos el cuerpo aún no se ha leído aquí, así que
 * su huella no compara el archivo (la clave sigue evitando duplicados).
 */
@Injectable()
export class IdempotenciaInterceptor implements NestInterceptor {
  private readonly logger = new Logger('Idempotencia');

  constructor(private readonly supabase: SupabaseService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Request & { user?: { id?: string } }>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const clave = req.headers['idempotency-key'];
    if (clave === undefined || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next.handle();
    if (typeof clave !== 'string' || !CLAVE_VALIDA.test(clave)) throw new BadRequestException('Idempotency-Key no válida.');

    const usuario = req.user?.id ?? null;
    const huella = huellaDe(req.method, req.path, req.body);
    return from(this.reservar(clave, usuario, huella, req.method, req.path)).pipe(
      mergeMap((r) => {
        if (r.tipo === 'sin_tabla') return next.handle();
        if (r.tipo === 'repetir') {
          res.setHeader('Idempotent-Replay', 'true');
          if (r.fila.status_code && r.fila.status_code >= 400) {
            return throwError(() => new HttpException(r.fila.respuesta as object, r.fila.status_code!));
          }
          return of(r.fila.respuesta);
        }
        return next.handle().pipe(
          mergeMap((data) => from(this.completar(clave, null, data ?? null)).pipe(mergeMap(() => of(data)))),
          catchError((err: unknown) => {
            const status = err instanceof HttpException ? err.getStatus() : 500;
            // Un rechazo de negocio es una respuesta definitiva; una caída permite reintentar.
            const guardar = status < 500 && status !== 408 && status !== 429
              ? this.completar(clave, status, err instanceof HttpException ? err.getResponse() : null)
              : this.liberar(clave);
            return from(guardar).pipe(mergeMap(() => throwError(() => err)));
          }),
        );
      }),
    );
  }

  private async reservar(clave: string, usuario: string | null, huella: string, metodo: string, ruta: string):
    Promise<{ tipo: 'nueva' | 'sin_tabla' } | { tipo: 'repetir'; fila: Fila }> {
    const nueva = { clave, user_id: usuario, huella, metodo, ruta, estado: 'procesando' };
    for (let vuelta = 0; vuelta < 2; vuelta++) {
      const { error } = await this.supabase.admin.from('idempotencia').insert(nueva);
      if (!error) return { tipo: 'nueva' };
      if (error.code === '42P01' || error.code === 'PGRST205') {
        this.logger.warn('La tabla idempotencia no existe: corre supabase_idempotencia.sql.');
        return { tipo: 'sin_tabla' };
      }
      if (error.code !== '23505') throw new HttpException(error.message, 503);
      const { data: fila } = await this.supabase.admin.from('idempotencia').select('*').eq('clave', clave).maybeSingle<Fila>();
      if (!fila) continue; // se borró entre medio: se intenta reservar otra vez
      switch (decidir(fila, usuario, huella)) {
        case 'repetir': return { tipo: 'repetir', fila };
        case 'en_curso': throw new ConflictException({ codigo: 'OPERACION_EN_CURSO', message: 'Esta operación ya se está procesando. Espera unos segundos y revisa antes de repetirla.' });
        case 'distinta': throw new UnprocessableEntityException({ codigo: 'IDEMPOTENCIA_DISTINTA', message: 'Los datos cambiaron respecto al intento anterior. Vuelve a enviarlos.' });
        case 'reintentar': await this.liberar(clave);
      }
    }
    throw new ConflictException({ codigo: 'OPERACION_EN_CURSO', message: 'Esta operación ya se está procesando. Espera unos segundos y revisa antes de repetirla.' });
  }

  private async completar(clave: string, status: number | null, respuesta: unknown) {
    const { error } = await this.supabase.admin.from('idempotencia')
      .update({ estado: 'completada', status_code: status, respuesta }).eq('clave', clave);
    if (error) this.logger.warn(`No se guardó el resultado de la clave ${clave.slice(0, 8)}…: ${error.message}`);
  }

  private async liberar(clave: string) {
    await this.supabase.admin.from('idempotencia').delete().eq('clave', clave);
  }
}
