import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request, Response } from 'express';
import { esDuplicado, esFallaDeServicio, MENSAJE_DUPLICADO, MENSAJE_SERVICIO } from './red';
import { idDe } from './rastreo';

/**
 * Si una petición falló porque Supabase no respondió (tiempo agotado, red caída),
 * responde 503 SERVICIO_NO_DISPONIBLE con un mensaje entendible, en lugar de un
 * 409/500 con el texto técnico. Así el front sabe que no es un error de negocio
 * y que puede reintentar más tarde. Todo lo demás pasa igual que siempre.
 */
@Catch()
export class FiltroServicioCaido extends BaseExceptionFilter {
  private readonly logger = new Logger('Red');

  catch(exception: unknown, host: ArgumentsHost) {
    const mensaje = exception instanceof HttpException
      ? (exception.getResponse() as { message?: unknown })?.message ?? exception.message
      : exception instanceof Error ? exception.message : undefined;
    const texto = Array.isArray(mensaje) ? mensaje.join(' ') : mensaje;
    if (host.getType() !== 'http') return super.catch(exception, host);
    const req = host.switchToHttp().getRequest<Request>();
    const res = host.switchToHttp().getResponse<Response>();
    // Una restricción UNIQUE frenó un duplicado (p. ej. dos envíos casi simultáneos).
    if (esDuplicado(texto)) {
      res.status(HttpStatus.CONFLICT).json({ statusCode: HttpStatus.CONFLICT, codigo: 'DUPLICADO', message: MENSAJE_DUPLICADO, idPeticion: idDe(req) });
      return;
    }
    if (!esFallaDeServicio(texto)) {
      if (exception instanceof HttpException) return super.catch(exception, host);
      // Errores de Express previos a Nest (cuerpo demasiado grande, JSON roto): son del cliente, no 500.
      const estado = (exception as { status?: unknown })?.status;
      if (typeof estado === 'number' && estado >= 400 && estado < 500) {
        res.status(estado).json({
          statusCode: estado, idPeticion: idDe(req),
          message: estado === 413 ? 'El contenido enviado es demasiado grande.' : 'La petición no es válida.',
        });
        return;
      }
      // Error no previsto: se registra una vez, con su id, y el usuario recibe el id para reportarlo.
      this.logger.error(`${idDe(req)} ${req.method} ${req.path}: ${exception instanceof Error ? exception.message : String(exception)}`,
        exception instanceof Error ? exception.stack : undefined);
      res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Ocurrió un error inesperado en el servidor.', idPeticion: idDe(req),
      });
      return;
    }
    // Sin datos del usuario ni del cuerpo: solo ruta y causa técnica.
    this.logger.warn(`${idDe(req)} Servicio interno no disponible en ${req.method} ${req.path}: ${String(mensaje).slice(0, 200)}`);
    res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      codigo: 'SERVICIO_NO_DISPONIBLE',
      message: MENSAJE_SERVICIO,
      idPeticion: idDe(req),
    });
  }
}
