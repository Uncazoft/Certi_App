import { HttpContext, HttpContextToken } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { nuevoId } from '../utils/ids';

/**
 * Clave de idempotencia de una operación crítica (Idempotency-Key).
 * La misma clave se conserva mientras el envío anterior no tuvo una respuesta
 * segura (corte de red, tiempo agotado, "en curso"): si el usuario vuelve a
 * intentarlo, el servidor reconoce la operación y no la ejecuta dos veces.
 * Con una respuesta definitiva (éxito o rechazo) la siguiente vez es otra operación.
 */
export class Intento {
  constructor(private clave: string | null = null, private readonly fija = false) {}

  /** Clave fija (p. ej. el id de un pendiente de la cola sin conexión). */
  static fijo(clave: string) { return new Intento(clave, true); }

  tomar(): string { return (this.clave ??= nuevoId()); }
  /** Respuesta definitiva: la próxima vez será otra operación. */
  terminar() { if (!this.fija) this.clave = null; }
  /** Los datos cambiaron respecto al intento anterior: clave nueva. */
  renovar() { if (!this.fija) this.clave = nuevoId(); }
}

export const INTENTO = new HttpContextToken<Intento | null>(() => null);

/** Contexto HTTP que lleva la clave de la operación. */
export function conIntento(intento: Intento): HttpContext {
  return new HttpContext().set(INTENTO, intento);
}

/**
 * Una clave por operación lógica ("formar-grupo:EC0217", "aviso:<expediente>"…),
 * para que un reintento del usuario use la misma clave que el envío cortado.
 */
@Injectable({ providedIn: 'root' })
export class IntentosService {
  private readonly mapa = new Map<string, Intento>();

  para(operacion: string): Intento {
    let i = this.mapa.get(operacion);
    if (!i) { i = new Intento(); this.mapa.set(operacion, i); }
    return i;
  }

  contexto(operacion: string): HttpContext { return conIntento(this.para(operacion)); }
}
