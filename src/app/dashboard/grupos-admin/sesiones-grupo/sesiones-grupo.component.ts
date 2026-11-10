import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import {
  CoursesService, SesionConConteo, IntegranteAsistencia, ListaSesion, TIPOS_SESION, TipoSesion,
  EstadoAsistenciaSesion, RegistroSesion,
} from '../../../core/services/courses.service';
import { EvaluacionPresencialService } from '../../../core/services/evaluacion-presencial.service';
import { ColaSinConexionService } from '../../../core/services/cola-sin-conexion.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { EstadoComponent } from '../../../shared/estado/estado.component';
import { apiErrorMessage } from '../../../core/utils/api-error';

const ESTADOS: { id: EstadoAsistenciaSesion; etiqueta: string; corto: string }[] = [
  { id: 'presente', etiqueta: 'Presente', corto: 'P' },
  { id: 'tarde', etiqueta: 'Tarde', corto: 'T' },
  { id: 'justificado', etiqueta: 'Justificado', corto: 'J' },
  { id: 'ausente', etiqueta: 'Ausente', corto: 'A' },
];
/** Debajo de este porcentaje se marca en la tabla de asistencia. */
const MINIMO_PCT = 80;

interface AltaSesion { session_date: string; start_time: string; end_time: string; tipo: TipoSesion; lugar: string; topic: string }

const hoyIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Pestaña Sesiones del grupo: agenda de sesiones (alineación, diagnóstico,
 * evaluación, resultados…), pase de lista con 4 estados (con o sin
 * conexión, usando la misma cola que Evaluación presencial) y el porcentaje
 * de asistencia de cada integrante. Inspirado en mod_attendance de Moodle.
 */
@Component({
  selector: 'app-sesiones-grupo',
  standalone: true,
  imports: [EstadoComponent],
  templateUrl: './sesiones-grupo.component.html',
  styleUrl: './sesiones-grupo.component.css',
})
export class SesionesGrupoComponent implements OnInit {
  private readonly cursos = inject(CoursesService);
  private readonly presencial = inject(EvaluacionPresencialService);
  protected readonly cola = inject(ColaSinConexionService);
  private readonly confirm = inject(ConfirmDialogService);

  groupId = input.required<string>();
  nombreGrupo = input('grupo');

  readonly tipos = TIPOS_SESION;
  readonly estados = ESTADOS;
  readonly minimo = MINIMO_PCT;
  readonly hoy = hoyIso();

  sesiones = signal<SesionConConteo[]>([]);
  resumen = signal<IntegranteAsistencia[]>([]);
  cargando = signal(true);
  error = signal('');
  aviso = signal('');
  sinConexionPermitida = signal(false);

  // Alta de sesión
  mostrarAlta = signal(false);
  alta = signal<AltaSesion>({ session_date: hoyIso(), start_time: '', end_time: '', tipo: 'otra', lugar: '', topic: '' });
  guardandoAlta = signal(false);

  // Pase de lista
  lista = signal<ListaSesion | null>(null);
  borrador = signal<ReadonlyMap<string, EstadoAsistenciaSesion>>(new Map());
  notas = signal<ReadonlyMap<string, string>>(new Map());
  guardandoLista = signal(false);

  proximas = computed(() => this.sesiones().filter(s => String(s.session_date).slice(0, 10) >= this.hoy));
  pasadas = computed(() => this.sesiones().filter(s => String(s.session_date).slice(0, 10) < this.hoy).reverse());
  cambios = computed(() => this.borrador().size + [...this.notas().keys()].filter(k => !this.borrador().has(k)).length);

  async ngOnInit() {
    this.cola.iniciar();
    this.presencial.opciones().then(o => this.sinConexionPermitida.set(o.sinConexion), () => this.sinConexionPermitida.set(false));
    await this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try {
      const r = await this.cursos.sesionesDeGrupo(this.groupId());
      this.sesiones.set(r.sesiones);
      this.resumen.set(r.resumen);
    } catch (e) { this.error.set(apiErrorMessage(e)); }
    finally { this.cargando.set(false); }
  }

  tipoLabel(t: string | null | undefined) { return TIPOS_SESION.find(x => x.id === t)?.etiqueta ?? 'Sesión'; }
  hora(t: string | null | undefined) { return t ? t.slice(0, 5) : ''; }
  fechaLarga(f: string) {
    const [a, m, d] = f.slice(0, 10).split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }

  setAlta<K extends keyof AltaSesion>(k: K, v: AltaSesion[K]) {
    this.alta.update(a => ({ ...a, [k]: v }));
  }

  async crearSesion() {
    const a = this.alta();
    if (!a.session_date) { this.aviso.set('Elige la fecha.'); return; }
    if (a.start_time && a.end_time && a.end_time <= a.start_time) { this.aviso.set('La hora de fin debe ser después de la de inicio.'); return; }
    this.guardandoAlta.set(true);
    const r = await this.cursos.crearSesion({
      group_id: this.groupId(), session_date: a.session_date, tipo: a.tipo,
      ...(a.start_time ? { start_time: a.start_time } : {}), ...(a.end_time ? { end_time: a.end_time } : {}),
      ...(a.lugar.trim() ? { lugar: a.lugar.trim() } : {}), ...(a.topic.trim() ? { topic: a.topic.trim() } : {}),
    });
    this.guardandoAlta.set(false);
    if (!r.ok) { this.aviso.set(r.error ?? 'No se pudo crear la sesión.'); return; }
    this.aviso.set('✅ Sesión agregada. También aparece en el Calendario.');
    this.mostrarAlta.set(false);
    this.alta.update(x => ({ ...x, topic: '' }));
    await this.cargar();
  }

  async alternarCancelada(s: SesionConConteo) {
    if (!s.cancelada) {
      const ok = await this.confirm.ask({
        title: 'Cancelar sesión', message: `¿Cancelar la sesión del ${this.fechaLarga(s.session_date)}?`,
        detail: 'Deja de contar para el porcentaje de asistencia y sale del Calendario. Puedes reactivarla.', confirmText: 'Sí, cancelar',
      });
      if (!ok) return;
    }
    const r = await this.cursos.actualizarSesion(s.id, { cancelada: !s.cancelada });
    this.aviso.set(r.ok ? (s.cancelada ? 'Sesión reactivada.' : 'Sesión cancelada.') : (r.error ?? 'No se pudo cambiar la sesión.'));
    if (r.ok) await this.cargar();
  }

  async borrar(s: SesionConConteo) {
    const ok = await this.confirm.ask({
      title: 'Borrar sesión', message: `¿Borrar la sesión del ${this.fechaLarga(s.session_date)}?`,
      detail: 'Solo se puede si aún no tiene asistencia. No se puede deshacer.', confirmText: 'Sí, borrar',
    });
    if (!ok) return;
    const r = await this.cursos.borrarSesion(s.id);
    this.aviso.set(r.ok ? 'Sesión borrada.' : (r.error ?? 'No se pudo borrar la sesión.'));
    if (r.ok) await this.cargar();
  }

  // ─── Pase de lista ───

  async pasarLista(s: SesionConConteo) {
    this.aviso.set('');
    this.borrador.set(new Map());
    this.notas.set(new Map());
    try { this.lista.set(await this.cursos.listaDeSesion(s.id)); }
    catch (e) { this.aviso.set(apiErrorMessage(e)); }
  }

  cerrarLista() { this.lista.set(null); }

  estadoDe(processId: string): EstadoAsistenciaSesion | null {
    return this.borrador().get(processId) ?? this.lista()?.integrantes.find(i => i.integrante_id === processId)?.registro?.estado ?? null;
  }
  notaDe(processId: string): string {
    return this.notas().get(processId) ?? this.lista()?.integrantes.find(i => i.integrante_id === processId)?.registro?.nota ?? '';
  }
  marcar(processId: string, e: EstadoAsistenciaSesion) { this.borrador.update(m => new Map(m).set(processId, e)); }
  anotar(processId: string, nota: string) { this.notas.update(m => new Map(m).set(processId, nota)); }

  /** Los que aún no tienen estado quedan como presentes. */
  todosPresentes() {
    const l = this.lista();
    if (!l) return;
    this.borrador.update(m => {
      const n = new Map(m);
      for (const i of l.integrantes) if (!this.estadoDe(i.integrante_id)) n.set(i.integrante_id, 'presente');
      return n;
    });
  }

  async guardarLista() {
    const l = this.lista();
    if (!l || !this.cambios()) return;
    const capturado = new Date().toISOString();
    const ids = new Set([...this.borrador().keys(), ...this.notas().keys()]);
    const registros: RegistroSesion[] = [];
    for (const id of ids) {
      const estado = this.estadoDe(id);
      if (!estado) continue; // Una nota sin estado no se guarda.
      registros.push({ integrante_id: id, estado, capturado_at: capturado, ...(this.notaDe(id).trim() ? { nota: this.notaDe(id).trim() } : {}) });
    }
    if (!registros.length) { this.aviso.set('Marca el estado de al menos una persona.'); return; }

    this.guardandoLista.set(true);
    try {
      const r = await this.cursos.guardarAsistenciaSesion(l.sesion.id, registros);
      const fallos = r.filter(x => !x.ok);
      this.aviso.set(fallos.length
        ? `Se guardaron ${r.length - fallos.length}; ${fallos.length} no: ${fallos.map(f => f.error).join(' · ')}`
        : `✅ Asistencia guardada (${r.length}).`);
      this.lista.set(null);
      await this.cargar();
    } catch (e) {
      const sinRed = e instanceof HttpErrorResponse && e.status === 0;
      if (sinRed && this.sinConexionPermitida()) {
        await this.cola.agregar({ tipo: 'sesion', processId: l.sesion.id, nombre: `Sesión del ${this.fechaLarga(l.sesion.session_date)}`, registros });
        this.aviso.set('Sin conexión: la asistencia quedó guardada en este dispositivo y se enviará sola al volver la señal.');
        this.lista.set(null);
      } else {
        this.aviso.set(sinRed ? 'Sin conexión. Intenta de nuevo cuando tengas señal.' : apiErrorMessage(e));
      }
    } finally {
      this.guardandoLista.set(false);
    }
  }
}
