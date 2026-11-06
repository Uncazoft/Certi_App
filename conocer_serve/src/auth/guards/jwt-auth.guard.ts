import { ExecutionContext, Injectable } from '@nestjs/common';
import { sesionInvalida } from '../../sesiones/sesiones.service';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  canActivate(context: ExecutionContext) {
    return super.canActivate(context);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleRequest<TUser = any>(err: any, user: TUser): TUser {
    if (err || !user) {
      throw err instanceof Error
        ? err
        : sesionInvalida('Token inválido o expirado. Inicia sesión nuevamente.');
    }
    return user;
  }
}
