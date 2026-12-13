import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { CalendarioService, EventoCalendario } from '../../core/services/calendario.service';
import { CasoBandeja, FilaBandeja, InicioAdmin } from '../../core/services/inicio.service';
import { DestinoInicio } from './inicio-candidato.component';
import { haceEs } from './inicio-formato';
import { CargaEvaluadoresComponent } from './carga-evaluadores.component';
import { QUITADAS_SUPER } from '../menu-super';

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
export class InicioAdminComponent implements OnInit {
  private readonly calendario = inject(CalendarioService);
  datos = input.required<InicioAdmin>();
  nombre = input('');
  ir = output<DestinoInicio>();
  recargar = output<void>();

  /** Evaluaciones y presentaciones de los próximos 7 días. */
  proximas = signal<EventoCalendario[]>([]);
  /** Avisos iguales seguidos (p. ej. cinco "foto de perfil" del mismo usuario) se muestran una vez con ×N. */
  actividad = computed(() => {
    const r: (InicioAdmin['actividad'][number] & { veces: number })[] = [];
    for (const a of this.datos().actividad) {
      const previo = r[r.length - 1];
      if (previo && previo.title === a.title && previo.message === a.message) { previo.veces++; previo.read = previo.read && a.read; }
      else r.push({ ...a, veces: 1 });
    }
    return r;
  });

  async ngOnInit() {
    const hoy = new Date(); const fin = new Date(hoy.getTime() + 7 * 86_400_000);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    try {
      const evs = await this.calendario.eventos(iso(hoy), iso(fin));
      this.proximas.set(evs.filter(e => e.tipo === 'evaluacion' || e.tipo === 'presentacion').sort((a, b) => a.fecha.localeCompare(b.fecha)));
    } catch { /* el resto del inicio sigue sirviendo */ }
  }
  dia(f: string) {
    const [a, m, d] = f.split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' });
  }

  /** Fila de la bandeja desplegada. */
  abierta = signal<string | null>(null);

  /** Primero lo que tiene casos; lo que está al día va al final. */
  bandeja = computed(() => [...this.datos().bandeja].sort((a, b) => Number(b.total > 0) - Number(a.total > 0)));
  pendientesTotal = computed(() => this.datos().bandeja.reduce((n, f) => n + f.total, 0));
  totalProcesos = computed(() => this.datos().porFase.reduce((n, f) => n + f.total, 0));
  avisosNuevos = computed(() => this.datos().actividad.filter(a => !a.read).length);
  maxFase = computed(() => Math.max(1, ...this.datos().porFase.map(f => f.total)));
  esSuper = computed(() => this.datos().rol === 'SUPER_ADMIN');

  /** El Super Admin ya no tiene las pestañas operativas: sus atajos no se ofrecen. */
  puede(tab: string) { return !(this.esSuper() && QUITADAS_SUPER.includes(tab)); }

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
