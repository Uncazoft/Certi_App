import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { EvaluacionPresencialService, AsistenciaBody } from './evaluacion-presencial.service';
import { EvidencesService } from './evidences.service';
import { CoursesService, RegistroSesion } from './courses.service';

/** Lo que se capturó sin señal y falta enviar. */
export type Pendiente =
  | { id: string; tipo: 'asistencia'; processId: string; nombre: string; creado: string; body: AsistenciaBody }
  | { id: string; tipo: 'foto'; processId: string; nombre: string; creado: string; archivo: Blob; archivoNombre: string; descripcion: string }
  /** Pase de lista de una sesión de grupo (processId = id de la sesión). */
  | { id: string; tipo: 'sesion'; processId: string; nombre: string; creado: string; registros: RegistroSesion[] };

/** Pendiente sin los campos que pone la cola (distribuye sobre la unión). */
export type NuevoPendiente = Pendiente extends infer P ? (P extends Pendiente ? Omit<P, 'id' | 'creado'> : never) : never;

const BD = 'certiapp-sin-conexion';
const ALMACEN = 'pendientes';

/**
 * Cola en el dispositivo (IndexedDB) para la evaluación presencial: si no
 * hay señal, el pase de lista y las fotos se guardan aquí y se envían solos
 * al volver la conexión (o al abrir la pantalla otra vez). Solo se usa si la
 * opción "Evaluación sin conexión" está encendida.
 *
 * Lo que el servidor rechaza (403/404/409/422…) no se reintenta para siempre:
 * se reporta y se quita de la cola.
 */
@Injectable({ providedIn: 'root' })
export class ColaSinConexionService {
  private readonly esNavegador = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly presencial = inject(EvaluacionPresencialService);
  private readonly evidencias = inject(EvidencesService);
  private readonly cursos = inject(CoursesService);

  readonly pendientes = signal<Pendiente[]>([]);
  readonly enLinea = signal(true);
  readonly enviando = signal(false);
  /** Lo que el servidor no aceptó al sincronizar (para mostrarlo una vez). */
  readonly rechazados = signal<string[]>([]);
  private iniciado = false;

  iniciar() {
    if (!this.esNavegador || this.iniciado) return;
    this.iniciado = true;
    this.enLinea.set(navigator.onLine);
    window.addEventListener('online', () => { this.enLinea.set(true); void this.sincronizar(); });
    window.addEventListener('offline', () => this.enLinea.set(false));
    void this.recargar().then(() => this.sincronizar());
  }

  async agregar(p: NuevoPendiente) {
    const item = { ...p, id: crypto.randomUUID(), creado: new Date().toISOString() } as Pendiente;
    await this.tx('readwrite', (s) => s.put(item));
    await this.recargar();
  }

  /** Envía lo pendiente en el orden en que se capturó. */
  async sincronizar() {
    if (!this.esNavegador || this.enviando() || !navigator.onLine) return;
    const lista = [...this.pendientes()].sort((a, b) => a.creado.localeCompare(b.creado));
    if (!lista.length) return;
    this.enviando.set(true);
    const rechazados: string[] = [];
    for (const p of lista) {
      try {
        if (p.tipo === 'asistencia') {
          await this.presencial.asistencia(p.processId, p.body);
        } else if (p.tipo === 'sesion') {
          await this.cursos.guardarAsistenciaSesion(p.processId, p.registros);
        } else {
          const archivo = new File([p.archivo], p.archivoNombre, { type: p.archivo.type || 'image/jpeg' });
          const r = await this.evidencias.upload(p.processId, archivo, 'foto_evaluacion', p.descripcion);
          if (!r.ok) throw new Error(r.error ?? 'No se pudo subir la foto.');
        }
        await this.quitar(p.id);
      } catch (e) {
        // Sin red: se queda para el siguiente intento.
        if (e instanceof HttpErrorResponse && e.status === 0) break;
        if (e instanceof Error && /failed to fetch|network|conexión/i.test(e.message)) break;
        rechazados.push(`${p.nombre}: ${e instanceof HttpErrorResponse ? (e.error?.message ?? e.message) : (e as Error).message}`);
        await this.quitar(p.id);
      }
    }
    this.enviando.set(false);
    if (rechazados.length) this.rechazados.set(rechazados);
    await this.recargar();
  }

  private async quitar(id: string) { await this.tx('readwrite', (s) => s.delete(id)); }

  private async recargar() {
    const todos = await this.tx<Pendiente[]>('readonly', (s) => s.getAll());
    this.pendientes.set(todos ?? []);
  }

  private abrir(): Promise<IDBDatabase> {
    return new Promise((ok, mal) => {
      const r = indexedDB.open(BD, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(ALMACEN)) r.result.createObjectStore(ALMACEN, { keyPath: 'id' }); };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => mal(r.error);
    });
  }

  private async tx<T = unknown>(modo: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T | null> {
    if (!this.esNavegador || typeof indexedDB === 'undefined') return null;
    try {
      const bd = await this.abrir();
      return await new Promise<T>((ok, mal) => {
        const t = bd.transaction(ALMACEN, modo);
        const req = op(t.objectStore(ALMACEN));
        req.onsuccess = () => ok(req.result as T);
        req.onerror = () => mal(req.error);
        t.oncomplete = () => bd.close();
      });
    } catch {
      // Modo privado o almacenamiento bloqueado: la cola no está disponible.
      return null;
    }
  }
}
