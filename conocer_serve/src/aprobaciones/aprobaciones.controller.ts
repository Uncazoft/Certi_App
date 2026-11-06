import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AprobacionesService } from './aprobaciones.service';
import { AprobarDto, RechazarDto } from './dto/decision.dto';

interface Req extends Request {
  user: { id: string; role: string };
}

/** Bandeja de aprobaciones de acciones críticas (solo super admin; el servicio lo valida). */
@Controller('aprobaciones')
@UseGuards(JwtAuthGuard)
export class AprobacionesController {
  constructor(private readonly svc: AprobacionesService) {}

  @Get()
  listar(@Request() req: Req) {
    return this.svc.listar(req.user);
  }

  @Post(':id/aprobar')
  @HttpCode(HttpStatus.OK)
  aprobar(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AprobarDto, @Request() req: Req) {
    return this.svc.aprobar(id, req.user, dto.password);
  }

  @Post(':id/rechazar')
  @HttpCode(HttpStatus.OK)
  rechazar(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RechazarDto, @Request() req: Req) {
    return this.svc.rechazar(id, req.user, dto.motivo);
  }

  @Post(':id/cancelar')
  @HttpCode(HttpStatus.OK)
  cancelar(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.cancelar(id, req.user);
  }
}
