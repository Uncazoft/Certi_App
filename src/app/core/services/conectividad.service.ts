import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { environment } from '../../../environments/environment';

/**
 * Estado de la conexión, visto desde el usuario:
 *  - sin_internet: el dispositivo no tiene red (caso A).
 *  - servidor_no_disponible: hay red, pero el servidor no responde (caso B).
 *  - servicio_interno: el servidor responde, pero su base de datos no (caso C).
 *  - reconectado: se acaba de recuperar (se muestra unos segundos).
 * La sesión vencida (caso D) la maneja sesionInterceptor.
 */
export type EstadoRed = 'conectado' | 'sin_internet' | 'servidor_no_disponible' | 'servicio_interno' | 'reconectado';

/** Esperas entre comprobaciones de salud mientras no hay servicio: 5, 10, 20, 40 y luego 60 s. */
const ESPERA_BASE_MS = 5_000;
const ESPERA_MAX_MS = 60_000;
const MS_RECONECTADO = 4_000;
const MS_HEALTH = 8_000;

/** Qué significa una respuesta fallida para la conexión (null = no es problema de red). */
export function clasificarFallo(status: number, codigo: unknown, enLinea: boolean): Exclude<EstadoRed, 'conectado' | 'reconectado'> | null {
  if (status === 0 || codigo === 'TIEMPO_AGOTADO') return enLinea ? 'servidor_no_disponible' : 'sin_internet';
  if (status === 503 && codigo === 'SERVICIO_NO_DISPONIBLE') return 'servicio_interno';
  if (status === 502 || status === 504 || (status === 503 && codigo !== 'MANTENIMIENTO')) return 'servidor_no_disponible';
  return null;
}

/** Espera exponencial con variación aleatoria (±20 %) para que no reintenten todos a la vez. */
export function esperaConJitter(intento: number, azar = Math.random()): number {
  const base = Math.min(ESPERA_MAX_MS, ESPERA_BASE_MS * 2 ** Math.max(0, intento));
  return Math.round(base * (0.8 + 0.4 * azar));
}

/**
 * Administrador central de conectividad. Lo alimenta redInterceptor con cada
 * respuesta y los eventos online/offline del navegador. Mientras no hay
 * servicio comprueba /api/health con espera creciente (nunca en bucle infinito
 * de golpe) y avisa cuando vuelve. No recarga la app ni repite operaciones.
 */
@Injectable({ providedIn: 'root' })
export class ConectividadService {
  private readonly navegador = isPlatformBrowser(inject(PLATFORM_ID));
  readonly estado = signal<EstadoRed>('conectado');
  /**
   * Una consulta de pantalla falló (error del servidor o tiempo agotado) aunque la
   * conexión siga bien: lo que se ve puede estar incompleto. Muchos servicios devuelven
   * "vacío" al fallar; con esto el usuario no confunde "no se pudo cargar" con "no hay datos".
   */
  readonly lecturaFallida = signal(false);
  reportarLecturaFallida() { this.lecturaFallida.set(true); }
  descartarLecturaFallida() { this.lecturaFallida.set(false); }
  /** Cuándo será la próxima comprobación automática (para "Reintentando en N s"). */
  readonly proximoIntento = signal<number | null>(null);
  /**
   * Circuit breaker: abierto (OPEN) mientras no hay servicio; las consultas de
   * fondo no se envían y la comprobación de salud hace de prueba controlada
   * (HALF-OPEN). Al responder la salud se cierra (CLOSED).
   */
  readonly circuitoAbierto = computed(() => !['conectado', 'reconectado'].includes(this.estado()));

  private intento = 0;
  private reloj: ReturnType<typeof setTimeout> | null = null;
  private relojReconectado: ReturnType<typeof setTimeout> | null = null;
  private comprobando = false;

  constructor() {
    if (!this.navegador) return;
    window.addEventListener('offline', () => this.caida('sin_internet'));
    window.addEventListener('online', () => void this.comprobar());
    if (!navigator.onLine) this.caida('sin_internet');
  }

  /** Una petición al backend salió bien: si estábamos sin servicio, se recuperó. */
  reportarExito() {
    if (!this.navegador) return;
    const e = this.estado();
    if (e === 'conectado' || e === 'reconectado') return;
    this.recuperado();
  }

  /** Una petición falló: se decide si es un problema de conexión. */
  reportarFallo(status: number, codigo: unknown) {
    if (!this.navegador) return;
    const tipo = clasificarFallo(status, codigo, navigator.onLine);
    if (tipo) this.caida(tipo);
  }

  /** Botón "Reintentar ahora". */
  reintentarAhora() { void this.comprobar(); }

  private caida(tipo: Exclude<EstadoRed, 'conectado' | 'reconectado'>) {
    if (this.relojReconectado) { clearTimeout(this.relojReconectado); this.relojReconectado = null; }
    const yaCaido = !['conectado', 'reconectado'].includes(this.estado());
    this.estado.set(tipo);
    if (!yaCaido) { this.intento = 0; this.programar(); }
  }

  private recuperado() {
    if (this.reloj) { clearTimeout(this.reloj); this.reloj = null; }
    this.proximoIntento.set(null);
    this.intento = 0;
    this.estado.set('reconectado');
    this.relojReconectado = setTimeout(() => { this.estado.set('conectado'); this.relojReconectado = null; }, MS_RECONECTADO);
  }

  private programar() {
    if (this.reloj) clearTimeout(this.reloj);
    const ms = esperaConJitter(this.intento++);
    this.proximoIntento.set(Date.now() + ms);
    this.reloj = setTimeout(() => void this.comprobar(), ms);
  }

  /** ¿Responden el servidor y su base de datos? Sin HttpClient, para no pasar por los interceptores. */
  private async comprobar() {
    if (!this.navegador || this.comprobando) return;
    if (!navigator.onLine) { this.caida('sin_internet'); this.programar(); return; }
    this.comprobando = true;
    try {
      const r = await fetch(`${environment.apiUrl}/health`, { cache: 'no-store', signal: AbortSignal.timeout(MS_HEALTH) });
      if (r.ok) { this.recuperado(); return; }
      this.estado.set(r.status === 503 ? 'servicio_interno' : 'servidor_no_disponible');
    } catch {
      this.estado.set(navigator.onLine ? 'servidor_no_disponible' : 'sin_internet');
    } finally {
      this.comprobando = false;
    }
    this.programar();
  }
}
