import { Controller, Get } from '@nestjs/common';
import { EstandaresService } from './estandares.service';

/**
 * Catálogo público de estándares — sin JwtAuthGuard a propósito: lo consume
 * el home para que visitantes sin sesión exploren las certificaciones antes
 * de registrarse. Solo expone campos básicos de estándares vigentes.
 */
@Controller('public/estandares')
export class PublicEstandaresController {
  constructor(private readonly svc: EstandaresService) {}

  @Get()
  list() { return this.svc.listPublic(); }
}
