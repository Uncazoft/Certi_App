import { Controller, Get, Header, HttpCode, HttpStatus, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CalendarioService } from './calendario.service';

interface Req extends Request {
  user: { id: string; role: string };
}

@Controller('calendario')
@UseGuards(JwtAuthGuard)
export class CalendarioController {
  constructor(private readonly svc: CalendarioService) {}

  // GET /calendario?desde=AAAA-MM-DD&hasta=AAAA-MM-DD[&evaluador_id=] — eventos de los planes de evaluación
  @Get()
  eventos(
    @Query('desde') desde: string | undefined,
    @Query('hasta') hasta: string | undefined,
    @Query('evaluador_id') evaluadorId: string | undefined,
    @Request() req: Req,
  ) {
    return this.svc.eventos(req.user, desde, hasta, evaluadorId || undefined);
  }

  // GET /calendario/ics — evaluaciones y presentaciones de los próximos 6 meses en formato iCalendar
  @Get('ics')
  @Header('Content-Type', 'text/calendar; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="certiapp-evaluaciones.ics"')
  ics(@Request() req: Req) {
    return this.svc.ics(req.user);
  }

  // POST /calendario/recordatorios — correr la revisión de recordatorios ahora (super admin)
  @Post('recordatorios')
  @HttpCode(HttpStatus.OK)
  recordatorios(@Request() req: Req) {
    return this.svc.enviarAhora(req.user);
  }
}
