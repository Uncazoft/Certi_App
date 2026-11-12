import { Component, computed, input, output, signal } from '@angular/core';
import { CasoBandeja, FilaBandeja, InicioAdmin } from '../../core/services/inicio.service';
import { DestinoInicio } from './inicio-candidato.component';
import { haceEs } from './inicio-formato';
import { CargaEvaluadoresComponent } from './carga-evaluadores.component';

/** Pestañas que abren un expediente si reciben ?exp= (las que alojan el reproductor). */
const PESTANAS_CON_EXPEDIENTE = ['dictamen', 'solicitudes-certificacion', 'reportes'];

/** Acciones de la auditoría en lenguaje de persona. */
const ACCION_AUDITORIA: Record<string, string> = {
  JUICIO_RATIFICADO: 'Ratificó un juicio',
  JUICIO_NO_RATIFICADO: 'No ratificó un juicio',
};

/**
 * Inicio del admin y del super admin: lo que solo la administración puede
 * destrabar, cómo va cada fase y la actividad reciente. Las métricas
 * generales viven en Reportes. Datos de GET /inicio.
 */
@Component({
  selector: 'app-inicio-admin',
  standalone: true,
  imports: [CargaEvaluadoresComponent],
  templateUrl: './inicio-admin.component.html',
  styleUrl: './inicio-admin.component.css',
})
export class InicioAdminComponent {
  datos = input.required<InicioAdmin>();
  nombre = input('');
  ir = output<DestinoInicio>();
  recargar = output<void>();

  /** Fila de la bandeja desplegada. */
  abierta = signal<string | null>(null);

  /** Primero lo que tiene casos; lo que está al día va al final. */
  bandeja = computed(() => [...this.datos().bandeja].sort((a, b) => Number(b.total > 0) - Number(a.total > 0)));
  pendientesTotal = computed(() => this.datos().bandeja.reduce((n, f) => n + f.total, 0));
  totalProcesos = computed(() => this.datos().porFase.reduce((n, f) => n + f.total, 0));
  avisosNuevos = computed(() => this.datos().actividad.filter(a => !a.read).length);
  maxFase = computed(() => Math.max(1, ...this.datos().porFase.map(f => f.total)));
  esSuper = computed(() => this.datos().rol === 'SUPER_ADMIN');

  alternar(clave: string) { this.abierta.set(this.abierta() === clave ? null : clave); }

  /** A dónde lleva un caso concreto de la bandeja. */
  irCaso(fila: FilaBandeja, caso: CasoBandeja) {
    if (fila.clave === 'fichas' && caso.id) return this.ir.emit({ tab: 'solicitudes', ficha: caso.id });
    if (fila.clave === 'documentos' && caso.id) return this.ir.emit({ tab: 'usuarios', usuario: caso.id });
    if (caso.process_id && PESTANAS_CON_EXPEDIENTE.includes(fila.destino)) {
      return this.ir.emit({ tab: fila.destino, exp: caso.process_id });
    }
    this.ir.emit({ tab: fila.destino });
  }
  irFila(fila: FilaBandeja) { this.ir.emit({ tab: fila.destino }); }
  abrirExpediente(processId: string) { this.ir.emit({ tab: 'solicitudes-certificacion', exp: processId }); }

  hace(f: string | null) { return haceEs(f); }
  ancho(total: number) { return Math.round(total / this.maxFase() * 100); }
  porcentajeFase(total: number) {
    const t = this.totalProcesos();
    return t > 0 ? Math.round((total / t) * 100) : 0;
  }
  accion(a: string) {
    return ACCION_AUDITORIA[a] ?? a.toLowerCase().replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
  }
}
