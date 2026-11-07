import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { IsIn, IsISO8601, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { EvaluacionPresencialService } from './evaluacion-presencial.service';
import type { EstadoAsistencia } from './evaluacion-presencial.service';

interface Req extends Request {
  user: { id: string; role: string };
}

export class AsistenciaDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Fecha no válida (AAAA-MM-DD).' })
  fecha: string;

  @IsIn(['presente', 'tarde', 'ausente'], { message: 'Estado de asistencia no válido.' })
  estado: EstadoAsistencia;

  @IsOptional() @Matches(/^\d{2}:\d{2}$/, { message: 'Hora no válida (HH:MM).' })
  hora?: string;

  @IsOptional() @IsString() @MaxLength(500, { message: 'La nota puede tener hasta 500 caracteres.' })
  nota?: string;

  /** Cuándo se capturó en el dispositivo (si se tomó sin conexión). */
  @IsOptional() @IsISO8601()
  capturado_at?: string;
}

export class FirmaDto {
  @IsString() @MaxLength(400_000)
  firma: string;
}

@Controller('evaluacion-presencial')
@UseGuards(JwtAuthGuard)
export class EvaluacionPresencialController {
  constructor(private readonly svc: EvaluacionPresencialService) {}

  // GET /evaluacion-presencial/opciones
  @Get('opciones')
  opciones() {
    return this.svc.opciones();
  }

  // GET /evaluacion-presencial/dia?fecha=AAAA-MM-DD
  @Get('dia')
  dia(@Query('fecha') fecha: string | undefined, @Request() req: Req) {
    return this.svc.dia(req.user, fecha || new Date().toISOString().slice(0, 10));
  }

  // POST /evaluacion-presencial/:processId/asistencia
  @Post(':processId/asistencia')
  @HttpCode(HttpStatus.OK)
  asistencia(@Param('processId', ParseUUIDPipe) processId: string, @Body() dto: AsistenciaDto, @Request() req: Req) {
    return this.svc.registrarAsistencia(req.user, processId, dto);
  }

  // GET/PUT/DELETE /evaluacion-presencial/firma — firma guardada del evaluador
  @Get('firma')
  miFirma(@Request() req: Req) {
    return this.svc.miFirma(req.user);
  }

  @Put('firma')
  guardarFirma(@Body() dto: FirmaDto, @Request() req: Req) {
    return this.svc.guardarFirma(req.user, dto.firma);
  }

  @Delete('firma')
  borrarFirma(@Request() req: Req) {
    return this.svc.borrarFirma(req.user);
  }
}
