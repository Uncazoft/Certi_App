import { Body, Controller, Get, Header, Put, Request, UseGuards } from '@nestjs/common';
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

  // GET /configuracion/manifest.webmanifest — sin sesión: manifest de la PWA con la marca elegida.
  @Get('manifest.webmanifest')
  @Header('Content-Type', 'application/manifest+json; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  manifiesto() {
    return this.svc.manifiesto();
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
