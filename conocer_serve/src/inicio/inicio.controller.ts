import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Request, UseGuards } from '@nestjs/common';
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

  // GET /inicio/evaluadores — carga de trabajo y acreditaciones de cada evaluador (administración)
  @Get('evaluadores')
  cargaEvaluadores(@Request() req: Req) {
    return this.svc.cargaEvaluadores(req.user);
  }

  // POST /inicio/recordar/:processId — recordarle al candidato lo que le falta
  @Post('recordar/:processId')
  @HttpCode(HttpStatus.OK)
  recordar(@Param('processId', ParseUUIDPipe) processId: string, @Request() req: Req) {
    return this.svc.recordar(req.user, processId);
  }
}
