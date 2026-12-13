import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';

/** Cabecera con la que el panel indica que el evaluador está en su sección "Mi certificación". */
export const CABECERA_COMO = 'x-actuar-como';

/**
 * Un evaluador también puede certificarse. Mientras usa "Mi certificación", el
 * panel manda `X-Actuar-Como: candidato` y la petición se atiende con el rol de
 * candidato. Solo baja permisos: cada regla de candidato ya limita todo a sus
 * propios expedientes, fichas y documentos.
 */
export function rolEfectivo<T extends { role: string }>(user: T, cabecera: unknown): T {
  return user?.role === 'EVALUADOR' && String(cabecera ?? '').toLowerCase() === 'candidato'
    ? { ...user, role: 'CANDIDATO' }
    : user;
}

@Injectable()
export class ComoCandidatoInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest();
    if (req?.user) req.user = rolEfectivo(req.user, req.headers?.[CABECERA_COMO]);
    return next.handle();
  }
}
