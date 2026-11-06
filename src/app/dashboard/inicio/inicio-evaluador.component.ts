import { Component, computed, input, output, signal } from '@angular/core';
import { AgendaItem, ExpedienteInicio, InicioEvaluador } from '../../core/services/inicio.service';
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
