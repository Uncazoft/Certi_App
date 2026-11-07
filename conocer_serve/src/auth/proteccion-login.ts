import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/** Intentos fallidos permitidos por cuenta dentro de la ventana. */
export const MAX_FALLOS_CUENTA = 5;
/** Intentos fallidos permitidos por IP (más alto: varias personas pueden compartir IP). */
export const MAX_FALLOS_IP = 50;
/** Ventana en la que se cuentan los fallos y duración del bloqueo. */
export const VENTANA_MS = 15 * 60 * 1000;

/**
 * Protección contra fuerza bruta en el inicio de sesión.
 *
 * Cuenta los fallos por cuenta (correo) y por IP en memoria del proceso. Al
 * llegar al límite, ese correo (o esa IP) no puede intentar de nuevo hasta que
 * pase la ventana. Un inicio de sesión correcto limpia los fallos de la cuenta.
 *
 * Limitación: vive en memoria de una sola instancia. Con varias instancias del
 * backend habría que llevarlo a un almacén compartido (p. ej. Redis o una tabla).
 * Detrás de un proxy, la IP solo es la del cliente si Express confía en el
 * proxy (`app.set('trust proxy', …)`); si no, todos comparten la del proxy, por
 * eso el límite por IP es alto y el bloqueo fino es por cuenta.
 */
@Injectable()
export class ProteccionLogin {
  private readonly porCuenta = new Map<string, number[]>();
  private readonly porIp = new Map<string, number[]>();

  /** Lanza 429 si la cuenta o la IP ya agotaron sus intentos. */
  verificar(email: string, ip: string | null, ahora = Date.now()): void {
    const cuenta = this.recientes(this.porCuenta, this.clave(email), ahora);
    const desdeIp = ip ? this.recientes(this.porIp, ip, ahora) : [];
    const bloqueo = cuenta.length >= MAX_FALLOS_CUENTA ? cuenta : desdeIp.length >= MAX_FALLOS_IP ? desdeIp : null;
    if (bloqueo) {
      const minutos = Math.max(1, Math.ceil((bloqueo[0] + VENTANA_MS - ahora) / 60_000));
      throw new HttpException(
        `Demasiados intentos fallidos. Espera ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'} e intenta de nuevo.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Registra un fallo. Devuelve true si con este fallo la cuenta quedó bloqueada. */
  registrarFallo(email: string, ip: string | null, ahora = Date.now()): boolean {
    const clave = this.clave(email);
    const cuenta = [...this.recientes(this.porCuenta, clave, ahora), ahora];
    this.porCuenta.set(clave, cuenta);
    if (ip) this.porIp.set(ip, [...this.recientes(this.porIp, ip, ahora), ahora]);
    this.podar(ahora);
    return cuenta.length === MAX_FALLOS_CUENTA;
  }

  /** Situación de una cuenta: fallos recientes y, si está bloqueada, hasta cuándo. */
  estado(email: string, ahora = Date.now()): { fallosRecientes: number; bloqueada: boolean; desbloqueaEn: string | null } {
    const fallos = this.recientes(this.porCuenta, this.clave(email), ahora);
    const bloqueada = fallos.length >= MAX_FALLOS_CUENTA;
    return {
      fallosRecientes: fallos.length,
      bloqueada,
      desbloqueaEn: bloqueada ? new Date(fallos[0] + VENTANA_MS).toISOString() : null,
    };
  }

  /** Inicio de sesión correcto: la cuenta empieza de cero. */
  limpiar(email: string): void {
    this.porCuenta.delete(this.clave(email));
  }

  private clave(email: string) { return email.toLowerCase().trim(); }

  private recientes(mapa: Map<string, number[]>, clave: string, ahora: number): number[] {
    return (mapa.get(clave) ?? []).filter((t) => ahora - t < VENTANA_MS);
  }

  /** Quita entradas vencidas para que la memoria no crezca sin límite. */
  private podar(ahora: number) {
    for (const mapa of [this.porCuenta, this.porIp]) {
      if (mapa.size < 1000) continue;
      for (const [k, v] of mapa) if (!v.some((t) => ahora - t < VENTANA_MS)) mapa.delete(k);
    }
  }
}
