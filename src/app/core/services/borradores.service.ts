import { DestroyRef, Injectable, PLATFORM_ID, WritableSignal, effect, inject, signal, untracked } from '@angular/core';
import { FormGroup } from '@angular/forms';
import { isPlatformBrowser } from '@angular/common';
import { AuthService } from './auth.service';
import { idb } from '../utils/almacen-local';

/** Un borrador más viejo que esto ya no se ofrece (y se borra). */
export const DIAS_BORRADOR = 7;
const MS_ESPERA = 700;

export interface Borrador<T> { datos: T; guardado: string }

/** ¿Este borrador sigue vigente? */
export function vigente(guardado: string, ahora = Date.now()): boolean {
  const t = Date.parse(guardado);
  return Number.isFinite(t) && ahora - t < DIAS_BORRADOR * 86_400_000;
}

/**
 * Borradores de formularios largos en el dispositivo: si se cae la red, se
 * cierra la pestaña o vence la sesión, lo escrito no se pierde. Cada borrador
 * es de un usuario (clave `usuario:formulario`) y se borra al enviar con éxito
 * o al cerrar sesión. Las firmas no se guardan: se vuelven a dibujar.
 */
@Injectable({ providedIn: 'root' })
export class BorradoresService {
  private readonly auth = inject(AuthService);
  private readonly navegador = isPlatformBrowser(inject(PLATFORM_ID));
  private relojes = new Map<string, ReturnType<typeof setTimeout>>();

  private id(clave: string) {
    const u = this.auth.currentUser()?.id;
    return this.navegador && u ? `${u}:${clave}` : null;
  }

  async leer<T>(clave: string): Promise<Borrador<T> | null> {
    const id = this.id(clave);
    if (!id) return null;
    const b = await idb<{ id: string; datos: T; guardado: string }>('borradores', 'readonly', s => s.get(id));
    if (!b) return null;
    if (!vigente(b.guardado)) { await this.borrar(clave); return null; }
    return { datos: b.datos, guardado: b.guardado };
  }

  /** Guarda poco después de la última tecla (no en cada una). */
  guardar(clave: string, datos: unknown) {
    const id = this.id(clave);
    if (!id) return;
    clearTimeout(this.relojes.get(id));
    this.relojes.set(id, setTimeout(() => {
      this.relojes.delete(id);
      void idb('borradores', 'readwrite', s => s.put({ id, datos, guardado: new Date().toISOString() }));
    }, MS_ESPERA));
  }

  async borrar(clave: string) {
    const id = this.id(clave);
    if (!id) return;
    clearTimeout(this.relojes.get(id));
    this.relojes.delete(id);
    await idb('borradores', 'readwrite', s => s.delete(id));
  }
}

/**
 * Une un formulario con su borrador. `iniciar(clave)` se llama cuando el
 * formulario ya tiene lo que viene del servidor: si hay un borrador distinto,
 * se aplica y `recuperado` dice de cuándo es. Mientras lo escrito sea igual a
 * lo cargado no se guarda nada.
 */
export class EnlaceBorrador {
  /** Fecha del borrador recuperado (para avisar y ofrecer descartarlo). */
  readonly recuperado = signal<string | null>(null);
  clave: string | null = null;
  private base = '';
  private valoresBase: Record<string, unknown> = {};
  private listo = false;

  constructor(
    private readonly svc: BorradoresService,
    private readonly leerValores: () => Record<string, unknown>,
    private readonly aplicar: (d: Record<string, unknown>) => void,
  ) {}

  async iniciar(clave: string) {
    this.listo = false;
    this.clave = clave;
    this.recuperado.set(null);
    this.valoresBase = this.leerValores();
    this.base = JSON.stringify(this.valoresBase);
    const b = await this.svc.leer<Record<string, unknown>>(clave);
    if (this.clave !== clave) return; // se cambió de expediente mientras se leía
    if (b && JSON.stringify(b.datos) !== this.base) {
      this.aplicar(b.datos);
      this.recuperado.set(b.guardado);
    }
    this.listo = true;
  }

  /** Lo llama el formulario en cada cambio. */
  cambio() {
    if (!this.listo || !this.clave) return;
    const v = this.leerValores();
    if (JSON.stringify(v) === this.base) void this.svc.borrar(this.clave);
    else this.svc.guardar(this.clave, v);
  }

  /** Vuelve a lo que venía del servidor y borra el borrador. */
  async descartar() {
    if (!this.clave) return;
    this.aplicar(this.valoresBase);
    this.recuperado.set(null);
    await this.svc.borrar(this.clave);
  }

  /** Se envió con éxito: el borrador ya no hace falta. */
  async enviado(clave = this.clave) {
    if (!clave) return;
    await this.svc.borrar(clave);
    if (clave === this.clave) { this.valoresBase = this.leerValores(); this.base = JSON.stringify(this.valoresBase); this.recuperado.set(null); }
  }
}

/** Borrador de un formulario hecho con señales. Llamar en el contexto de inyección (campo o constructor). */
export function borradorDeSenales(campos: Record<string, WritableSignal<unknown>>): EnlaceBorrador {
  const enlace = new EnlaceBorrador(
    inject(BorradoresService),
    () => Object.fromEntries(Object.entries(campos).map(([k, s]) => [k, s()])),
    d => { for (const [k, s] of Object.entries(campos)) if (k in d) s.set(d[k]); },
  );
  effect(() => {
    for (const s of Object.values(campos)) s();
    untracked(() => enlace.cambio());
  });
  return enlace;
}

/** Borrador de un formulario reactivo; `excluir` son campos que no se guardan (firmas, aceptaciones). */
export function borradorDeFormulario(svc: BorradoresService, form: FormGroup, excluir: string[], destroyRef: DestroyRef): EnlaceBorrador {
  const enlace = new EnlaceBorrador(
    svc,
    () => Object.fromEntries(Object.entries(form.getRawValue() as Record<string, unknown>).filter(([k]) => !excluir.includes(k))),
    d => form.patchValue(d),
  );
  const sub = form.valueChanges.subscribe(() => enlace.cambio());
  destroyRef.onDestroy(() => sub.unsubscribe());
  return enlace;
}
