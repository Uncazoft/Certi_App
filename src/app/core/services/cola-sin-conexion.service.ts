import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { esFallaDeRed } from '../utils/api-error';
import { EvaluacionPresencialService, AsistenciaBody } from './evaluacion-presencial.service';
import { EvidencesService } from './evidences.service';
import { EvidenciaGrupoService } from './evidencia-grupo.service';
import { CoursesService, RegistroSesion } from './courses.service';
import { Intento } from './intentos';
import { AuthService } from './auth.service';
import { idb } from '../utils/almacen-local';
import { nuevoId } from '../utils/ids';

/** Lo que se capturó sin señal y falta enviar. */
export type Pendiente =
  | { id: string; tipo: 'asistencia'; processId: string; nombre: string; creado: string; body: AsistenciaBody }
  | { id: string; tipo: 'foto'; processId: string; nombre: string; creado: string; archivo: Blob; archivoNombre: string; descripcion: string }
  /** Foto de la evaluación de un grupo (processId = id del grupo). */
  | { id: string; tipo: 'foto_grupo'; processId: string; nombre: string; creado: string; archivo: Blob; archivoNombre: string; descripcion: string }
  /** Pase de lista de una sesión de grupo (processId = id de la sesión). */
  | { id: string; tipo: 'sesion'; processId: string; nombre: string; creado: string; registros: RegistroSesion[] };
/** Quién lo capturó: en un equipo compartido, cada quien envía solo lo suyo. */
type ConUsuario = { usuario?: string };

/** Pendiente sin los campos que pone la cola (distribuye sobre la unión). */
export type NuevoPendiente = Pendiente extends infer P ? (P extends Pendiente ? Omit<P, 'id' | 'creado'> : never) : never;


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
  private readonly evidenciaGrupo = inject(EvidenciaGrupoService);
  private readonly cursos = inject(CoursesService);
  private readonly auth = inject(AuthService);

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
    const item = { ...p, id: nuevoId(), creado: new Date().toISOString(), usuario: this.auth.currentUser()?.id } as Pendiente & ConUsuario;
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
        } else if (p.tipo === 'foto_grupo') {
          const archivo = new File([p.archivo], p.archivoNombre, { type: p.archivo.type || 'image/jpeg' });
          const r = await this.evidenciaGrupo.subir(p.processId, archivo, 'foto_evaluacion', p.descripcion, Intento.fijo(p.id));
          if (!r.ok) throw new Error(r.error ?? 'No se pudo subir la foto.');
        } else {
          const archivo = new File([p.archivo], p.archivoNombre, { type: p.archivo.type || 'image/jpeg' });
          const r = await this.evidencias.upload(p.processId, archivo, 'foto_evaluacion', p.descripcion, undefined, Intento.fijo(p.id));
          if (!r.ok) throw new Error(r.error ?? 'No se pudo subir la foto.');
        }
        await this.quitar(p.id);
      } catch (e) {
        // Sin red: se queda para el siguiente intento.
        if (esFallaDeRed(e)) break;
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
    const yo = this.auth.currentUser()?.id;
    const todos = await this.tx<(Pendiente & ConUsuario)[]>('readonly', (s) => s.getAll());
    this.pendientes.set((todos ?? []).filter(p => !p.usuario || p.usuario === yo));
  }

  private tx<T = unknown>(modo: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest) {
    return idb<T>('pendientes', modo, op);
  }
}
