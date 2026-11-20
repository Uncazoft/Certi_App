import { Body, Controller, HttpCode, HttpStatus, Logger, Post, Req } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { Limitador } from './limitador';
import { idDe } from './rastreo';

export class ErrorClienteDto {
  @IsString() @MaxLength(500)
  mensaje: string;

  @IsOptional() @IsString() @MaxLength(4000)
  pila?: string;

  /** Ruta de la pantalla (sin query). */
  @IsOptional() @IsString() @MaxLength(300)
  ruta?: string;
}

/**
 * Errores de JavaScript que ocurren en el navegador (P4). Sin esto, un fallo
 * de pantalla solo lo ve el usuario. Público (también falla antes de iniciar
 * sesión), con límite por IP y sin guardar datos personales: solo mensaje,
 * pila y ruta, en los registros del servidor.
 */
@Controller('errores-cliente')
export class ErroresClienteController {
  private readonly logger = new Logger('Cliente');
  private readonly limite = new Limitador(20, 10 * 60_000, 'Demasiados reportes.');

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  reportar(@Body() dto: ErrorClienteDto, @Req() req: Request) {
    this.limite.registrar(req.ip ?? 'sin-ip');
    const ruta = (dto.ruta ?? '-').split('?')[0];
    this.logger.warn(`${idDe(req)} ${ruta} ${dto.mensaje}${dto.pila ? `\n${dto.pila}` : ''}`);
  }
}
