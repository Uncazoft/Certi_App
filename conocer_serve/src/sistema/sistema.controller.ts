import { Body, Controller, Get, HttpCode, HttpStatus, Post, Request, UseGuards } from '@nestjs/common';
import { RevocarTodasDto } from './dto/revocar-todas.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SistemaService } from './sistema.service';

interface Req extends Request {
  user: { id: string; role: string; email: string };
}

/** Centro de control del super admin. El permiso se valida en el servicio. */
@Controller('sistema')
@UseGuards(JwtAuthGuard)
export class SistemaController {
  constructor(private readonly svc: SistemaService) {}

  // GET /sistema/estado
  @Get('estado')
  estado(@Request() req: Req) {
    return this.svc.estado(req.user);
  }

  // GET /sistema/integridad — revisión de integridad de los datos (solo lectura)
  @Get('integridad')
  integridad(@Request() req: Req) {
    return this.svc.integridad(req.user);
  }

  // POST /sistema/revocar-sesiones — emergencia: cierra las sesiones de todos menos la propia.
  @Post('revocar-sesiones')
  @HttpCode(HttpStatus.OK)
  revocarSesiones(@Body() dto: RevocarTodasDto, @Request() req: Req) {
    return this.svc.revocarTodas(req.user, dto.password, dto.motivo);
  }
}
