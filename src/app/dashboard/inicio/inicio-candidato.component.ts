import { signal, inject, Component, computed, input, output } from '@angular/core';
import { CalendarioService } from '../../core/services/calendario.service';
import { UnirseCodigoComponent } from './unirse-codigo/unirse-codigo.component';
import { fechaCortaEs, fechaLargaEs } from './inicio-formato';
import { CertificadoInicio, ExpedienteInicio, FichaInicio, InicioCandidato, PasoTurno } from '../../core/services/inicio.service';

/** A dónde lleva un botón del Inicio: una pestaña y, si aplica, un expediente en una etapa. */
export interface DestinoInicio {
  tab: string;
  exp?: string;
  etapa?: string;
  /** Solicitudes de ficha: resalta esta ficha. */
  ficha?: string;
  /** Usuarios: abre el detalle de este usuario. */
  usuario?: string;
}

/** Las 4 fases del expediente, en orden (mismas que el reproductor del expediente). */
const FASES = [
  { id: 'inicio', titulo: 'Inicio' },
  { id: 'evaluacion', titulo: 'Evaluación' },
  { id: 'resultados', titulo: 'Resultados' },
  { id: 'certificacion', titulo: 'Certificado' },
];

/** Qué está pasando en cada etapa mientras el candidato espera. */
const ESPERA_POR_ETAPA: Record<string, string> = {
  DIAGNOSTICO: 'Está preparando y revisando tu diagnóstico.',
  CARTA_COMPROMISO: 'Está revisando la decisión que tomaste en tu diagnóstico.',
  PREPARACION_EVALUACION: 'Está preparando tu plan de evaluación; te llegará para que lo revises.',
  RECOPILACION_EVIDENCIAS: 'Está revisando tus evidencias y aplicando el instrumento de evaluación.',
  EMISION_JUICIO: 'Está preparando el juicio de tu evaluación.',
  PRESENTACION_RESULTADOS: 'Pronto te presentará tus resultados.',
  RATIFICACION_DICTAMEN: 'Está revisando que tu evaluación se hizo conforme a la norma.',
  TRAMITE_CERTIFICADO: 'Está tramitando tu certificado ante CONOCER.',
};


/**
 * Inicio del candidato: su siguiente paso, en grande y con una sola acción.
 * Sin proceso, la guía de cómo llegar a uno. Los datos vienen de GET /inicio.
 */
@Component({
  selector: 'app-inicio-candidato',
  standalone: true,
  imports: [UnirseCodigoComponent],
  templateUrl: './inicio-candidato.component.html',
  styleUrl: './inicio-candidato.component.css',
})
export class InicioCandidatoComponent {
  datos = input.required<InicioCandidato>();
  nombre = input('');
  /** El panel abre la pestaña (y el expediente en la etapa, si se indica). */
  ir = output<DestinoInicio>();

  private readonly calendario = inject(CalendarioService);
  descargandoIcs = signal(false);
  avisoIcs = signal('');
  /** Descarga un .ics con su evaluación y presentación de resultados (con alarma un día antes). */
  async agregarACalendario() {
    this.descargandoIcs.set(true);
    const ok = await this.calendario.descargarIcs();
    this.descargandoIcs.set(false);
    this.avisoIcs.set(ok ? 'Abre el archivo descargado para agregarlo.' : 'No se pudo descargar. Intenta de nuevo.');
  }

  readonly fases = FASES;

  /** Expedientes en curso: primero los que esperan algo del candidato. */
  enCurso = computed(() => this.datos().expedientes
    .filter(e => e.turno.estado === 'en_curso')
    .sort((a, b) => Number(b.misPasos.length > 0) - Number(a.misPasos.length > 0)));
  terminados = computed(() => this.datos().expedientes.filter(e => e.turno.estado === 'terminado'));
  tieneProceso = computed(() => this.datos().expedientes.some(e => e.turno.estado !== 'cancelado'));

  /** Fichas de estándares que todavía no tienen expediente (en revisión, observadas o validadas). */
  fichasSinProceso = computed(() => {
    const conProceso = new Set(this.datos().expedientes.filter(e => e.turno.estado !== 'cancelado').map(e => e.estandar?.codigo));
    return this.datos().fichas.filter(f => !conProceso.has(f.estandar_codigo ?? ''));
  });
  /** La ficha que manda en la guía sin proceso: la más reciente. */
  fichaGuia = computed<FichaInicio | null>(() => this.fichasSinProceso()[0] ?? null);

  certificadoDe(e: ExpedienteInicio): CertificadoInicio | null {
    return this.datos().certificados.find(c => c.process_id === e.id) ?? null;
  }

  /** Estado de cada fase en la barra de avance. */
  estadoFase(e: ExpedienteInicio, faseId: string): 'hecha' | 'actual' | 'pendiente' {
    if (e.turno.estado === 'terminado') return 'hecha';
    const actual = FASES.findIndex(f => f.id === e.fase?.id);
    const i = FASES.findIndex(f => f.id === faseId);
    return i < actual ? 'hecha' : i === actual ? 'actual' : 'pendiente';
  }

  /**
   * Lo que está esperando el candidato, dicho para él. Los pasos del turno
   * están redactados para quien los hace ("Validar evidencias"), así que aquí
   * se traducen por etapa.
   */
  espera(e: ExpedienteInicio): { titulo: string; detalle: string | null } {
    const p: PasoTurno | undefined = e.turno.pasos[0];
    if (!p) return { titulo: 'Tu expediente está al día', detalle: 'Te avisaremos cuando haya algo nuevo.' };
    if (p.accion.startsWith('Habilitar')) {
      return { titulo: 'Tu evaluador te abrirá la siguiente etapa', detalle: 'Cuando la habilite, aquí verás qué te toca hacer.' };
    }
    const titulo = p.actor === 'ADMIN' ? 'La administración está revisando tu expediente' : 'Tu evaluador está trabajando en tu expediente';
    return { titulo, detalle: ESPERA_POR_ETAPA[p.etapa] ?? 'Te avisaremos cuando te toque continuar.' };
  }

  abrir(e: ExpedienteInicio, etapa?: string) {
    this.ir.emit({ tab: 'mi-certificacion', exp: e.id, ...(etapa ? { etapa } : {}) });
  }

  fecha(f: string | null): string { return fechaLargaEs(f); }
  fechaEmision(f: string): string { return fechaCortaEs(f); }

  /** Paso de la guía sin proceso: 1 ficha, 2 validación, 3 grupo. */
  pasoGuia(n: 1 | 2 | 3): 'hecha' | 'actual' | 'pendiente' | 'observada' {
    const f = this.fichaGuia();
    if (!f) return n === 1 ? 'actual' : 'pendiente';
    const validada = ['validada', 'aprobada'].includes(f.status);
    if (n === 1) return 'hecha';
    if (n === 2) return validada ? 'hecha' : f.status === 'rechazada' ? 'observada' : 'actual';
    return validada ? 'actual' : 'pendiente';
  }
}
