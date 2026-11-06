import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Límite de solicitudes por clave (normalmente la IP) dentro de una ventana,
 * en memoria del proceso. Para endpoints públicos que no deben poder usarse
 * sin freno (registro, verificación de certificados, cotizaciones).
 *
 * Limitación: es por instancia; con varias instancias del backend cada una
 * cuenta por separado. Detrás de un proxy, la IP solo es la del cliente si
 * Express confía en el proxy (`app.set('trust proxy', …)`).
 */
export class Limitador {
  private readonly usos = new Map<string, number[]>();

  constructor(
    private readonly maximo: number,
    private readonly ventanaMs: number,
    private readonly mensaje: string,
  ) {}

  /** Cuenta un uso; lanza 429 si la clave ya agotó su cupo en la ventana. */
  registrar(clave: string, ahora = Date.now()): void {
    const recientes = (this.usos.get(clave) ?? []).filter((t) => ahora - t < this.ventanaMs);
    if (recientes.length >= this.maximo) throw new HttpException(this.mensaje, HttpStatus.TOO_MANY_REQUESTS);
    recientes.push(ahora);
    this.usos.set(clave, recientes);
    if (this.usos.size > 5000) this.podar(ahora);
  }

  private podar(ahora: number) {
    for (const [k, v] of this.usos) if (!v.some((t) => ahora - t < this.ventanaMs)) this.usos.delete(k);
  }
}
