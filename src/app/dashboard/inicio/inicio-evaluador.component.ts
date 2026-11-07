import { Component, computed, inject, input, output, signal } from '@angular/core';
import { AgendaItem, CredencialAlerta, ExpedienteInicio, InicioEvaluador, InicioService } from '../../core/services/inicio.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { DestinoInicio } from './inicio-candidato.component';
import { fechaLargaEs, partesAgenda } from './inicio-formato';
import { resolveCategoryMeta, CategoryMeta } from '../../shared/estandar-categories';

/** Cuántas filas de "Te toca" se ven antes de "Ver todos". */
const VISIBLES = 6;

interface GrupoEspera { accion: string; casos: ExpedienteInicio[] }

/**
 * Inicio del evaluador: qué expedientes necesitan su acción, su agenda de la
 * semana y quiénes están esperando al candidato. Los datos vienen de GET /inicio.
 */
@Component({
  selector: 'app-inicio-evaluador',
  standalone: true,
  templateUrl: './inicio-evaluador.component.html',
  styleUrl: './inicio-evaluador.component.css',
})
export class InicioEvaluadorComponent {
  datos = input.required<InicioEvaluador>();
  nombre = input('');
  ir = output<DestinoInicio>();
  /** El panel abre "Mi perfil → Documentos". */
  verDocumentos = output<void>();

  verTodos = signal(false);

  private readonly inicioSvc = inject(InicioService);
  /** Expedientes a los que ya se les envió recordatorio (incluye los de esta visita). */
  private readonly recordadosAhora = signal<ReadonlySet<string>>(new Set());
  /** Recordatorios en vuelo: id de expediente o "grupo:<acción>". */
  enviando = signal<ReadonlySet<string>>(new Set());
  avisoRecordar = signal<{ ok: boolean; texto: string } | null>(null);

  /** Expedientes con algo para el evaluador; primero los que llevan más tiempo en su etapa. */
  teToca = computed(() => this.datos().expedientes
    .filter(e => e.turno.estado === 'en_curso' && e.misPasos.length > 0)
    .sort((a, b) => (a.turno.desde ?? '9999').localeCompare(b.turno.desde ?? '9999')));
  teTocaVisibles = computed(() => this.verTodos() ? this.teToca() : this.teToca().slice(0, VISIBLES));
  hayMas = computed(() => this.teToca().length > VISIBLES);

  /** Los que esperan a otro, agrupados por lo que falta. */
  private esperaDe(actor: 'CANDIDATO' | 'ADMIN'): GrupoEspera[] {
    const grupos = new Map<string, ExpedienteInicio[]>();
    for (const e of this.datos().expedientes) {
      if (e.turno.estado !== 'en_curso' || e.misPasos.length) continue;
      const paso = e.turno.pasos.find(p => p.actor === actor);
      if (!paso) continue;
      grupos.set(paso.accion, [...(grupos.get(paso.accion) ?? []), e]);
    }
    return [...grupos].map(([accion, casos]) => ({ accion, casos })).sort((a, b) => b.casos.length - a.casos.length);
  }
  esperandoCandidato = computed(() => this.esperaDe('CANDIDATO'));
  esperandoAdmin = computed(() => this.esperaDe('ADMIN'));
  /** Expedientes distintos en espera (uno puede esperar al candidato y a la administración a la vez). */
  totalEspera = computed(() => new Set([...this.esperandoCandidato(), ...this.esperandoAdmin()].flatMap(g => g.casos.map(e => e.id))).size);

  recordado(e: ExpedienteInicio): boolean {
    return !!e.recordadoHoy || this.recordadosAhora().has(e.id);
  }
  pendientesDeRecordar(g: GrupoEspera): ExpedienteInicio[] {
    return g.casos.filter(e => !this.recordado(e));
  }
  estaEnviando(clave: string): boolean { return this.enviando().has(clave); }

  /** Recordarle a un candidato lo que le falta. */
  async recordar(e: ExpedienteInicio) {
    if (this.recordado(e) || this.estaEnviando(e.id)) return;
    this.marcarEnvio(e.id, true);
    try {
      const r = await this.inicioSvc.recordar(e.id);
      this.marcarRecordado(e.id);
      this.avisoRecordar.set({ ok: true, texto: r.message });
    } catch (err) {
      this.avisoRecordar.set({ ok: false, texto: apiErrorMessage(err) });
    } finally {
      this.marcarEnvio(e.id, false);
    }
  }

  /** Recordarles a todos los de un grupo de espera (uno por uno; los ya recordados se saltan). */
  async recordarTodos(g: GrupoEspera) {
    const clave = 'grupo:' + g.accion;
    const casos = this.pendientesDeRecordar(g);
    if (!casos.length || this.estaEnviando(clave)) return;
    this.marcarEnvio(clave, true);
    let enviados = 0;
    const fallos: string[] = [];
    for (const e of casos) {
      try { await this.inicioSvc.recordar(e.id); this.marcarRecordado(e.id); enviados++; }
      catch (err) { fallos.push(`${e.candidato ?? e.folio}: ${apiErrorMessage(err)}`); }
    }
    this.marcarEnvio(clave, false);
    const base = enviados === 1 ? 'Se envió 1 recordatorio.' : `Se enviaron ${enviados} recordatorios.`;
    this.avisoRecordar.set({ ok: fallos.length === 0, texto: fallos.length ? `${base} No se pudo con ${fallos.join(' · ')}` : base });
  }

  private marcarRecordado(id: string) { this.recordadosAhora.update(s => new Set([...s, id])); }
  private marcarEnvio(clave: string, activo: boolean) {
    this.enviando.update(s => { const n = new Set(s); if (activo) n.add(clave); else n.delete(clave); return n; });
  }

  credenciales = computed(() => [...(this.datos().credenciales ?? [])].sort((a, b) => (a.dias ?? -9999) - (b.dias ?? -9999)));
  nombresDespues(c: CredencialAlerta): string { return c.evaluacionesDespues.slice(0, 3).map(x => x.candidato).join(', '); }
  cuandoVence(c: { dias: number | null; estado: string }): string {
    if (c.estado === 'revocada' || c.estado === 'cancelada') return `está ${c.estado}`;
    if (c.dias === null || c.estado === 'vencida') return c.dias === null ? 'está vencida' : `venció hace ${-c.dias} ${-c.dias === 1 ? 'día' : 'días'}`;
    if (c.dias === 0) return 'vence hoy';
    return `vence en ${c.dias} ${c.dias === 1 ? 'día' : 'días'}`;
  }

  categoryMeta(nameOrCode?: string | null): CategoryMeta {
    return resolveCategoryMeta(nameOrCode ?? '');
  }

  abrir(e: ExpedienteInicio, etapa?: string) {
    this.ir.emit({ tab: 'mis-procesos', exp: e.id, ...(etapa ? { etapa } : {}) });
  }
  abrirAgenda(a: AgendaItem) {
    this.ir.emit({ tab: 'mis-procesos', exp: a.process_id });
  }

  otrasAcciones(e: ExpedienteInicio): string {
    return e.misPasos.slice(1).map(p => p.accion.charAt(0).toLowerCase() + p.accion.slice(1)).join(', ');
  }
  partes(f: string | null) { return partesAgenda(f); }
  fecha(f: string | null) { return fechaLargaEs(f); }
  /** Las acciones del candidato están en segunda persona ("Firma tu carta"); para el evaluador, en tercera. */
  enTercera(accion: string): string {
    return accion
      .replace(/^Lee y acepta tus/, 'Aceptar sus')
      .replace(/^Responde tu/, 'Responder su')
      .replace(/^Sube la foto de tu examen diagnóstico y fírmalo/, 'Subir y firmar su examen diagnóstico')
      .replace(/^Firma tu/, 'Firmar su')
      .replace(/^Revisa y acepta tu/, 'Aceptar su')
      .replace(/^Entrega tus/, 'Entregar sus')
      .replace(/^Revisa tus resultados y responde/, 'Responder a sus resultados')
      .replace(/^Elige cómo quieres recibir tu/, 'Elegir cómo recibir su')
      .replace(/^Contesta la/, 'Contestar la');
  }
}
