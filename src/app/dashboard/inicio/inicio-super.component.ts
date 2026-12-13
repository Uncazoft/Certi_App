import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { InicioAdmin } from '../../core/services/inicio.service';
import { EstadoSistema, SistemaService } from '../../core/services/sistema.service';
import { ConfiguracionService, MARCAS } from '../../core/services/configuracion.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { DestinoInicio } from './inicio-candidato.component';
import { haceEs } from './inicio-formato';
import { accionAuditoria } from '../../core/utils/acciones-auditoria';

const ROLES: { clave: string; nombre: string }[] = [
  { clave: 'CANDIDATO', nombre: 'Candidatos' },
  { clave: 'EVALUADOR', nombre: 'Evaluadores' },
  { clave: 'ADMIN', nombre: 'Administración' },
  { clave: 'SUPER_ADMIN', nombre: 'Super admin' },
];
const MODULOS: Record<string, string> = {
  registroPublico: 'Registro público', cotizaciones: 'Cotizaciones', verificacionPublica: 'Verificación pública',
  evaluacionSinConexion: 'Evaluación sin conexión', firmaGuardada: 'Firma guardada', recordatoriosCandidato: 'Recordatorios automáticos',
};

/**
 * Inicio del Super Admin: gobierno del sistema, no la operación diaria (esa es
 * del Admin). Salud y seguridad, acciones críticas por aprobar, usuarios,
 * configuración vigente, cambios sensibles y un resumen global de solo lectura.
 * Datos de GET /sistema/estado y de GET /inicio (procesos y pendientes).
 */
@Component({
  selector: 'app-inicio-super',
  standalone: true,
  imports: [DecimalPipe],
  templateUrl: './inicio-super.component.html',
  styleUrl: './inicio-super.component.css',
})
export class InicioSuperComponent implements OnInit {
  private readonly sistema = inject(SistemaService);
  protected readonly config = inject(ConfiguracionService);

  datos = input.required<InicioAdmin>();
  nombre = input('');
  ir = output<DestinoInicio>();
  recargar = output<void>();

  estado = signal<EstadoSistema | null>(null);
  error = signal('');
  cargando = signal(true);

  readonly roles = ROLES;
  totalProcesos = computed(() => this.datos().porFase.reduce((n, f) => n + f.total, 0));
  maxFase = computed(() => Math.max(1, ...this.datos().porFase.map(f => f.total)));
  pendientes = computed(() => this.datos().bandeja.filter(f => f.total > 0));
  modulosApagados = computed(() => Object.entries(this.config.publica().modulos).filter(([, v]) => !v).map(([k]) => MODULOS[k] ?? k));
  marca = computed(() => MARCAS[this.config.publica().app.marca].nombre);
  maxRol = computed(() => Math.max(1, ...ROLES.map(r => this.estado()?.usuarios.porRol[r.clave] ?? 0)));

  async ngOnInit() {
    void this.config.cargarPublica();
    await this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try { this.estado.set(await this.sistema.estado()); }
    catch (e) { this.error.set(apiErrorMessage(e)); }
    finally { this.cargando.set(false); }
  }

  actualizar() { void this.cargar(); this.recargar.emit(); }
  /** Abre una sección de Sistema (Estado, Configuración o Auditoría). */
  sistemaEn(sub: 'centro-control' | 'configuracion' | 'auditoria') { this.ir.emit({ tab: sub }); }

  hace(f: string | null) { return haceEs(f); }
  ancho(total: number, max: number) { return Math.round(total / max * 100); }
  readonly accion = accionAuditoria;
}
