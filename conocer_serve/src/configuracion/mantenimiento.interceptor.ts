import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { from, Observable, switchMap } from 'rxjs';
import { ADMIN_ROLES } from '../common/roles';
import { ConfiguracionService } from './configuracion.service';

/**
 * Modo mantenimiento: corta las peticiones autenticadas de quien no es
 * administrador (candidatos y evaluadores) con 503 MANTENIMIENTO. Corre después
 * de los guards, así que ya conoce el rol. La administración sigue trabajando
 * para poder desactivarlo. Las rutas públicas (página pública, verificación,
 * configuración pública) no pasan por aquí con usuario y siguen respondiendo;
 * el login y el registro de no administradores se cortan en AuthService.
 */
@Injectable()
export class MantenimientoInterceptor implements NestInterceptor {
  constructor(private readonly config: ConfiguracionService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<{ user?: { role?: string } }>();
    const rol = req.user?.role;
    if (!rol || ADMIN_ROLES.includes(rol)) return next.handle();
    return from(this.config.exigirSinMantenimiento()).pipe(switchMap(() => next.handle()));
  }
}
