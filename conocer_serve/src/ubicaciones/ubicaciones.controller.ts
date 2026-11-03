import { BadRequestException, Controller, Get, NotFoundException, Param, Request, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UbicacionesService } from './ubicaciones.service';

interface Req extends Request {
  user: { id: string; role: string };
}

@Controller('ubicaciones')
@UseGuards(JwtAuthGuard)
export class UbicacionesController {
  constructor(private readonly svc: UbicacionesService) {}

  /** 200 con datos (fuente sepomex o local), 404 si el CP no existe, 503 si no hay forma de consultarlo. */
  @Get('cp/:cp')
  async buscarPorCodigoPostal(@Param('cp') cp: string, @Request() req: Req) {
    if (!/^\d{5}$/.test(cp)) throw new BadRequestException('El código postal debe tener 5 dígitos.');
    this.svc.registrarConsulta(req.user.id);
    const resultado = await this.svc.consultarPorCP(cp);
    if (resultado === 'no_existe') throw new NotFoundException('Este código postal no existe.');
    if (!resultado) throw new ServiceUnavailableException('No pudimos consultar el código postal. Captura los datos manualmente.');
    return { data: resultado };
  }
}
