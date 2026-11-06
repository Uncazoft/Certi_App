import { Body, Controller, Get, Put, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ConfiguracionService } from './configuracion.service';
import { ActualizarConfiguracionDto } from './dto/actualizar-configuracion.dto';

interface Req extends Request {
  user: { id: string; role: string };
}

@Controller('configuracion')
export class ConfiguracionController {
  constructor(private readonly svc: ConfiguracionService) {}

  // GET /configuracion/publica — sin sesión: mantenimiento y módulos públicos.
  @Get('publica')
  publica() {
    return this.svc.publica();
  }

  // GET /configuracion — super admin: configuración completa e historial.
  @Get()
  @UseGuards(JwtAuthGuard)
  obtener(@Request() req: Req) {
    return this.svc.paraSuperAdmin(req.user);
  }

  // PUT /configuracion — super admin, con motivo.
  @Put()
  @UseGuards(JwtAuthGuard)
  actualizar(@Body() dto: ActualizarConfiguracionDto, @Request() req: Req) {
    return this.svc.actualizar(req.user, dto, dto.motivo);
  }
}
