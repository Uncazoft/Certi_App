import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Observabilidad mínima (P4): cada petición lleva un identificador
 * (X-Request-Id) que viaja en la respuesta y en los registros. Si un usuario
 * reporta "me salió un error, código 1a2b3c4d", se busca así en los logs.
 * No se registra el cuerpo ni datos del usuario: solo método, ruta, estado y tiempo.
 */
export const CABECERA_ID = 'x-request-id';
/** Más de esto se registra como petición lenta. */
export const MS_LENTA = 3_000;
const ID_VALIDO = /^[A-Za-z0-9-]{8,64}$/;

const logger = new Logger('HTTP');

/** El id que mandó el cliente (si es válido) o uno nuevo. */
export function idPara(recibido: unknown): string {
  return typeof recibido === 'string' && ID_VALIDO.test(recibido) ? recibido : randomUUID();
}

export function idDe(req: Request): string {
  return (req as Request & { idPeticion?: string }).idPeticion ?? '-';
}

export function rastreo() {
  return (req: Request, res: Response, next: NextFunction) => {
    const id = idPara(req.headers[CABECERA_ID]);
    (req as Request & { idPeticion?: string }).idPeticion = id;
    res.setHeader('X-Request-Id', id);
    const inicio = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number((process.hrtime.bigint() - inicio) / 1_000_000n);
      // Sin la query: puede traer datos (búsquedas, correos).
      const linea = `${id} ${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms}ms`;
      if (res.statusCode >= 500) logger.error(linea);
      else if (ms > MS_LENTA) logger.warn(`lenta ${linea}`);
    });
    next();
  };
}
