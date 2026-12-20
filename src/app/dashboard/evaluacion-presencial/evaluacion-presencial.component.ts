import { Component, computed, inject, OnInit, output, PLATFORM_ID, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import {
  CandidatoDia, GrupoDia, DiaPresencial, EstadoAsistencia, EvaluacionPresencialService, FirmaGuardadaService, RegistroAsistencia,
} from '../../core/services/evaluacion-presencial.service';
import { ColaSinConexionService } from '../../core/services/cola-sin-conexion.service';
import { EvidencesService } from '../../core/services/evidences.service';
import { EvidenciaGrupoService } from '../../core/services/evidencia-grupo.service';
import { apiErrorMessage, esFallaDeRed } from '../../core/utils/api-error';
import { idb } from '../../core/utils/almacen-local';
import { AuthService } from '../../core/services/auth.service';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { SignaturePadComponent } from '../../shared/signature-pad/signature-pad.component';
import { DestinoInicio } from '../inicio/inicio-candidato.component';

/** Prefijo de las copias viejas en localStorage (solo para borrarlas). */
const CACHE = 'certiapp-presencial-';
const DIAS_COPIA = 3;
const ESTADOS: { id: EstadoAsistencia; etiqueta: string }[] = [
  { id: 'presente', etiqueta: 'Presente' },
  { id: 'tarde', etiqueta: 'Llegó tarde' },
  { id: 'ausente', etiqueta: 'No asistió' },
];

/** Fecha local AAAA-MM-DD (no UTC: a las 7 p. m. en México "hoy" sigue siendo hoy). */
function hoyLocal(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const horaActual = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/**
 * Evaluación presencial: la pantalla del evaluador el día de la evaluación,
 * pensada para tableta o teléfono. Quién se evalúa ese día, pase de lista
 * con un toque, fotos de la evaluación con la cámara y acceso al expediente.
 * Si la opción está encendida, funciona sin señal: guarda en el dispositivo
 * y envía al volver la conexión.
 */
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
@Component({
  selector: 'app-evaluacion-presencial',
  standalone: true,
  imports: [EstadoComponent, SignaturePadComponent],
  templateUrl: './evaluacion-presencial.component.html',
  styleUrl: './evaluacion-presencial.component.css',
})
export class EvaluacionPresencialComponent implements OnInit {
  private readonly dialogo = inject(ConfirmDialogService);
  private readonly svc = inject(EvaluacionPresencialService);
  private readonly evidencias = inject(EvidencesService);
  private readonly evidenciaGrupo = inject(EvidenciaGrupoService);
  readonly cola = inject(ColaSinConexionService);
  readonly firmaSvc = inject(FirmaGuardadaService);
  private readonly esNavegador = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly auth = inject(AuthService);

  ir = output<DestinoInicio>();

  readonly estados = ESTADOS;
  readonly hoy = hoyLocal();
  fecha = signal(hoyLocal());
  datos = signal<DiaPresencial | null>(null);
  cargando = signal(true);
  error = signal('');
  /** Se muestra la última copia guardada en el dispositivo (sin conexión). */
  desdeCache = signal(false);
  aviso = signal<{ ok: boolean; texto: string } | null>(null);
  busqueda = signal('');
  notaAbierta = signal<string | null>(null);
  subiendo = signal<ReadonlySet<string>>(new Set());
  nuevaFirma = signal<string | null>(null);
  editandoFirma = signal(false);

  sinConexion = computed(() => this.datos()?.opciones.sinConexion ?? false);
  candidatos = computed(() => {
    const q = this.busqueda().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    const lista = this.datos()?.candidatos ?? [];
    return q ? lista.filter(c => [c.candidato, c.folio, c.estandar?.codigo].join(' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q)) : lista;
  });
  resumen = computed(() => {
    const l = this.datos()?.candidatos ?? [];
    const n = (e: EstadoAsistencia) => l.filter(c => c.asistencia?.estado === e).length;
    return { total: l.length, presente: n('presente'), tarde: n('tarde'), ausente: n('ausente'), sinRegistro: l.filter(c => !c.asistencia).length };
  });
  /** Pendientes de envío por expediente (de la cola del dispositivo). */
  pendientesDe = computed(() => {
    const m = new Map<string, { asistencia: number; fotos: number }>();
    for (const p of this.cola.pendientes()) {
      const v = m.get(p.processId) ?? { asistencia: 0, fotos: 0 };
      if (p.tipo === 'foto' || p.tipo === 'foto_grupo') v.fotos++; else v.asistencia++;
      m.set(p.processId, v);
    }
    return m;
  });

  async ngOnInit() {
    if (this.esNavegador) { this.cola.iniciar(); this.borrarCopiasViejas(); }
    void this.firmaSvc.cargar();
    await this.cargar();
  }

  async cambiarFecha(f: string) {
    if (!f || f === this.fecha()) return;
    this.fecha.set(f);
    this.aviso.set(null);
    await this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    this.desdeCache.set(false);
    try {
      const d = await this.svc.dia(this.fecha());
      this.datos.set(d);
      if (d.opciones.sinConexion) this.guardarCopia(d);
      if (d.opciones.sinConexion) void this.cola.sincronizar();
    } catch (e) {
      const copia = await this.leerCopia(this.fecha());
      if (copia && esFallaDeRed(e)) {
        this.datos.set(copia);
        this.desdeCache.set(true);
      } else {
        this.error.set(apiErrorMessage(e));
      }
    } finally {
      this.cargando.set(false);
    }
  }

  // ── Pase de lista ───────────────────────────────────────────────────────
  async marcar(c: CandidatoDia, estado: EstadoAsistencia, extra: { hora?: string; nota?: string } = {}) {
    const anterior = c.asistencia;
    const ahora = new Date().toISOString();
    const body = {
      fecha: this.fecha(), estado,
      hora: extra.hora ?? (estado === 'ausente' ? undefined : anterior?.hora ?? horaActual()),
      nota: extra.nota ?? anterior?.nota ?? undefined,
      capturado_at: ahora,
    };
    // Se ve al instante; si falla, se regresa.
    this.ponerAsistencia(c.process_id, { fecha: body.fecha, estado, hora: body.hora ?? null, nota: body.nota ?? null, capturado_at: ahora, registrado_at: ahora });
    if (this.sinConexion() && !this.cola.enLinea()) {
      await this.encolarAsistencia(c, body);
      return;
    }
    try {
      const r = await this.svc.asistencia(c.process_id, body);
      this.ponerAsistencia(c.process_id, r.asistencia);
      if (this.datos()?.opciones.sinConexion) this.guardarCopia(this.datos()!);
    } catch (e) {
      if (this.sinConexion() && esFallaDeRed(e)) {
        await this.encolarAsistencia(c, body);
        return;
      }
      this.ponerAsistencia(c.process_id, anterior);
      this.aviso.set({ ok: false, texto: `${c.candidato ?? c.folio}: ${apiErrorMessage(e)}` });
    }
  }

  /** Para grupos grandes: todos los que aún no tienen registro, como presentes. */
  async marcarRestantesPresentes() {
    const restantes = (this.datos()?.candidatos ?? []).filter(c => !c.asistencia);
    if (!restantes.length || !(await this.dialogo.ask({ title: 'Pasar lista', message: `¿Marcar como presentes a los ${restantes.length} que faltan por registrar?`, unPaso: true, confirmText: 'Marcar presentes' }))) return;
    for (const c of restantes) await this.marcar(c, 'presente');
    this.aviso.set({ ok: true, texto: `${restantes.length} marcados como presentes.` });
  }

  async guardarNota(c: CandidatoDia, nota: string, hora: string) {
    if (!c.asistencia) return;
    await this.marcar(c, c.asistencia.estado, { nota, hora: hora || undefined });
    this.notaAbierta.set(null);
  }

  private async encolarAsistencia(c: CandidatoDia, body: { fecha: string; estado: EstadoAsistencia; hora?: string; nota?: string; capturado_at: string }) {
    await this.cola.agregar({ tipo: 'asistencia', processId: c.process_id, nombre: c.candidato ?? c.folio, body });
    this.aviso.set({ ok: true, texto: 'Sin conexión: se guardó en este dispositivo y se enviará al volver la señal.' });
    if (this.datos()) this.guardarCopia(this.datos()!);
  }

  private ponerAsistencia(processId: string, a: RegistroAsistencia | null) {
    this.datos.update(d => d && ({ ...d, candidatos: d.candidatos.map(c => c.process_id === processId ? { ...c, asistencia: a } : c) }));
  }

  // ── Fotos de la evaluación ──────────────────────────────────────────────
  async subirFoto(c: CandidatoDia, ev: Event) {
    const input = ev.target as HTMLInputElement;
    const archivos = Array.from(input.files ?? []);
    input.value = '';
    if (!archivos.length) return;
    this.marcarSubida(c.process_id, true);
    let ok = 0, guardadas = 0;
    const descripcion = `Evaluación presencial ${this.fecha()}`;
    for (const f of archivos) {
      if (this.sinConexion() && !this.cola.enLinea()) {
        await this.cola.agregar({ tipo: 'foto', processId: c.process_id, nombre: c.candidato ?? c.folio, archivo: f, archivoNombre: f.name || 'foto.jpg', descripcion });
        guardadas++;
        continue;
      }
      const r = await this.evidencias.upload(c.process_id, f, 'foto_evaluacion', descripcion);
      if (r.ok) ok++;
      else if (this.sinConexion() && /conexión/i.test(r.error ?? '')) {
        await this.cola.agregar({ tipo: 'foto', processId: c.process_id, nombre: c.candidato ?? c.folio, archivo: f, archivoNombre: f.name || 'foto.jpg', descripcion });
        guardadas++;
      } else {
        this.aviso.set({ ok: false, texto: `${c.candidato ?? c.folio}: ${r.error}` });
      }
    }
    this.marcarSubida(c.process_id, false);
    if (ok) this.datos.update(d => d && ({ ...d, candidatos: d.candidatos.map(x => x.process_id === c.process_id ? { ...x, fotos: x.fotos + ok } : x) }));
    if (ok || guardadas) {
      this.aviso.set({ ok: true, texto: guardadas
        ? `${guardadas} ${guardadas === 1 ? 'foto guardada' : 'fotos guardadas'} en el dispositivo; se subirán al volver la señal.`
        : `${ok} ${ok === 1 ? 'foto subida' : 'fotos subidas'} al expediente de ${c.candidato ?? c.folio}.` });
    }
  }
  /** Fotos de la evaluación de un grupo: una sola subida para todo el grupo. */
  async subirFotoGrupo(g: GrupoDia, ev: Event) {
    const input = ev.target as HTMLInputElement;
    const archivos = Array.from(input.files ?? []);
    input.value = '';
    if (!archivos.length) return;
    this.marcarSubida(g.id, true);
    let ok = 0, guardadas = 0;
    const descripcion = `Evaluación presencial ${this.fecha()}`;
    for (const f of archivos) {
      if (this.sinConexion() && !this.cola.enLinea()) {
        await this.cola.agregar({ tipo: 'foto_grupo', processId: g.id, nombre: g.nombre, archivo: f, archivoNombre: f.name || 'foto.jpg', descripcion });
        guardadas++;
        continue;
      }
      const r = await this.evidenciaGrupo.subir(g.id, f, 'foto_evaluacion', descripcion);
      if (r.ok) ok++;
      else if (this.sinConexion() && /conexión/i.test(r.error ?? '')) {
        await this.cola.agregar({ tipo: 'foto_grupo', processId: g.id, nombre: g.nombre, archivo: f, archivoNombre: f.name || 'foto.jpg', descripcion });
        guardadas++;
      } else {
        this.aviso.set({ ok: false, texto: `${g.nombre}: ${r.error}` });
      }
    }
    this.marcarSubida(g.id, false);
    if (ok) this.datos.update(d => d && ({ ...d, grupos: (d.grupos ?? []).map(x => x.id === g.id ? { ...x, fotos: x.fotos + ok } : x) }));
    if (ok || guardadas) {
      this.aviso.set({ ok: true, texto: guardadas
        ? `${guardadas} ${guardadas === 1 ? 'foto guardada' : 'fotos guardadas'} en el dispositivo; se subirán al volver la señal.`
        : `${ok} ${ok === 1 ? 'foto subida' : 'fotos subidas'} a la evidencia del grupo ${g.nombre}.` });
    }
  }
  estaSubiendo(id: string) { return this.subiendo().has(id); }
  private marcarSubida(id: string, activo: boolean) {
    this.subiendo.update(s => { const n = new Set(s); if (activo) n.add(id); else n.delete(id); return n; });
  }

  abrirExpediente(c: CandidatoDia) {
    this.ir.emit({ tab: 'mis-procesos', exp: c.process_id, etapa: 'RECOPILACION_EVIDENCIAS' });
  }

  // ── Firma guardada ──────────────────────────────────────────────────────
  async guardarFirma() {
    const f = this.nuevaFirma();
    if (!f) return;
    try {
      await this.firmaSvc.guardar(f);
      this.editandoFirma.set(false);
      this.nuevaFirma.set(null);
      this.aviso.set({ ok: true, texto: 'Firma guardada. Aparecerá como opción al firmar planes, diagnósticos y juicios.' });
    } catch (e) { this.aviso.set({ ok: false, texto: apiErrorMessage(e) }); }
  }
  async borrarFirma() {
    if (!(await this.dialogo.ask({ title: 'Borrar firma guardada', message: 'Tendrás que dibujar tu firma cada vez.', confirmText: 'Sí, borrar' }))) return;
    try { await this.firmaSvc.borrar(); this.aviso.set({ ok: true, texto: 'Firma guardada eliminada.' }); }
    catch (e) { this.aviso.set({ ok: false, texto: apiErrorMessage(e) }); }
  }

  // ── Copia local del día (solo con "sin conexión" encendido) ─────────────
  // En IndexedDB (no localStorage), por usuario, se borra al cerrar sesión y caduca a los DIAS_COPIA días.
  private idCopia(fecha: string) {
    const u = this.auth.currentUser()?.id;
    return this.esNavegador && u ? `${u}:presencial:${fecha}` : null;
  }
  private guardarCopia(d: DiaPresencial) {
    const id = this.idCopia(d.fecha);
    if (!id) return;
    void idb('copias', 'readwrite', s => s.put({ id, datos: d, guardada: new Date().toISOString() }));
  }
  private async leerCopia(fecha: string): Promise<DiaPresencial | null> {
    const id = this.idCopia(fecha);
    if (!id) return null;
    const c = await idb<{ datos: DiaPresencial; guardada: string }>('copias', 'readonly', s => s.get(id));
    if (!c) return null;
    if (Date.now() - Date.parse(c.guardada) > DIAS_COPIA * 86_400_000) {
      await idb('copias', 'readwrite', s => s.delete(id));
      return null;
    }
    return c.datos;
  }
  /** Las copias que versiones anteriores dejaron en localStorage se borran. */
  private borrarCopiasViejas() {
    if (!this.esNavegador) return;
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith(CACHE)) localStorage.removeItem(k);
    } catch { /* almacenamiento bloqueado */ }
  }

  // ── Formato ─────────────────────────────────────────────────────────────
  fechaLarga(f: string) {
    const [a, m, d] = f.split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  fechaCorta(f: string) {
    if (f === this.hoy) return 'Hoy';
    const [a, m, d] = f.split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  hora(iso: string | null | undefined) { return iso ? new Date(iso).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' }) : ''; }
  etiquetaEstado(e: EstadoAsistencia) { return ESTADOS.find(x => x.id === e)?.etiqueta ?? e; }
}
