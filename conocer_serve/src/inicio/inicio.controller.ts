import { Controller, Get, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { InicioService } from './inicio.service';

interface Req extends Request {
  user: { id: string; role: string; email: string };
}

/** Pestaña Inicio: lo que le toca hacer hoy a quien consulta, según su rol. */
@Controller('inicio')
@UseGuards(JwtAuthGuard)
export class InicioController {
  constructor(private readonly svc: InicioService) {}

  // GET /inicio
  @Get()
  inicio(@Request() req: Req) {
    return this.svc.inicio(req.user);
  }
}
