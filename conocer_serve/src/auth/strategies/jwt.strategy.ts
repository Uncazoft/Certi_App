import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { SesionesService, sesionInvalida } from '../../sesiones/sesiones.service';

export interface JwtPayload {
  sub: string;         // user id
  email: string;
  role: string;
  iat?: number;        // emitido en (segundos), lo agrega jsonwebtoken
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(config: ConfigService, private readonly sesiones: SesionesService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload) {
    if (!payload?.sub) {
      throw sesionInvalida('Token inválido.');
    }
    // El token es auténtico; falta confirmar que el usuario siga activo, con
    // el mismo rol y que su sesión no se haya cerrado desde administración.
    await this.sesiones.verificar(payload.sub, payload.role, payload.iat);
    return {
      id: payload.sub,
      email: payload.email,
      role: payload.role,
    };
  }
}
