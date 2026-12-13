import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CambioConfiguracion, ConfiguracionPublica, ConfiguracionService, MARCAS, Marca } from '../../core/services/configuracion.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';

type Modulo = keyof ConfiguracionPublica['modulos'];

/** Qué hace cada módulo público y qué pasa si se apaga. */
const MODULOS: { clave: Modulo; nombre: string; que: string; siSeApaga: string }[] = [
  { clave: 'registroPublico', nombre: 'Registro público', que: 'Crear cuentas de candidato desde la página de registro.',
    siSeApaga: 'Nadie nuevo podrá crear cuenta. Quienes ya tienen cuenta siguen entrando.' },
  { clave: 'cotizaciones', nombre: 'Cotizaciones', que: 'Formulario de cotización para empresas e instituciones en la página pública.',
    siSeApaga: 'El formulario se oculta y no se reciben solicitudes nuevas. Las ya recibidas no cambian.' },
  { clave: 'verificacionPublica', nombre: 'Verificación pública', que: 'Comprobar un certificado por folio o con el QR impreso.',
    siSeApaga: 'Los QR de los certificados ya entregados dejarán de verificarse. Úsalo solo en una emergencia.' },
  { clave: 'evaluacionSinConexion', nombre: 'Evaluación sin conexión',
    que: 'En la evaluación presencial, el pase de lista y las fotos se guardan en el dispositivo del evaluador si no hay señal y se envían al volver.',
    siSeApaga: 'Sin señal no se podrá registrar nada: el evaluador tendrá que esperar a tener conexión.' },
  { clave: 'firmaGuardada', nombre: 'Firma guardada del evaluador',
    que: 'El evaluador guarda su firma una vez y la elige al firmar planes, diagnósticos y juicios. Enciéndela solo si sus formatos lo permiten.',
    siSeApaga: 'Los evaluadores firman a mano cada vez. Las firmas ya guardadas no se usan (cada uno puede borrar la suya).' },
  { clave: 'recordatoriosCandidato', nombre: 'Recordatorios automáticos',
    que: 'Avisa al candidato 7 días y 1 día antes de su evaluación o presentación de resultados (con lugar, horario y qué llevar), y al evaluador de su agenda del día siguiente.',
    siSeApaga: 'Nadie recibe avisos automáticos; el evaluador puede seguir usando "Recordarle" a mano.' },
];
const fechaHora = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Configuración global (solo super admin): modo mantenimiento y módulos públicos, con historial. */
@Component({
  selector: 'app-configuracion',
  standalone: true,
  imports: [PaginadorComponent, EstadoComponent],
  templateUrl: './configuracion.component.html',
  styleUrl: './configuracion.component.css',
})
export class ConfiguracionComponent implements OnInit {
  readonly pagHistorial = paginar(() => this.historial());
  private readonly svc = inject(ConfiguracionService);
  readonly modulos = MODULOS;
  readonly marcas = (Object.keys(MARCAS) as Marca[]).map(clave => ({ clave, ...MARCAS[clave] }));

  cargando = signal(true);
  error = signal('');
  disponible = signal(true);
  historial = signal<CambioConfiguracion[]>([]);
  /** Lo guardado y lo que se está editando. */
  guardada = signal<ConfiguracionPublica | null>(null);
  borrador = signal<ConfiguracionPublica | null>(null);
  motivo = signal('');
  guardando = signal(false);
  errorGuardar = signal('');
  listo = signal('');

  hayCambios = computed(() => JSON.stringify(this.borrador()) !== JSON.stringify(this.guardada()));
  puedeGuardar = computed(() => this.hayCambios() && this.motivo().trim().length >= 5 && !this.guardando() && this.disponible());

  ngOnInit() { void this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try {
      const r = await this.svc.obtener();
      this.guardada.set(r.config);
      this.borrador.set(structuredClone(r.config));
      this.disponible.set(r.disponible);
      this.historial.set(r.historial);
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.cargando.set(false);
    }
  }

  fijarMantenimiento(campo: 'activo' | 'mensaje' | 'hasta', valor: boolean | string) {
    this.listo.set('');
    this.borrador.update(b => b && ({ ...b, mantenimiento: { ...b.mantenimiento, [campo]: campo === 'hasta' ? (valor ? new Date(String(valor)).toISOString() : null) : valor } }));
  }
  fijarMarca(marca: Marca) {
    this.listo.set('');
    this.borrador.update(b => b && ({ ...b, app: { marca } }));
  }

  fijarModulo(clave: Modulo, valor: boolean) {
    this.listo.set('');
    this.borrador.update(b => b && ({ ...b, modulos: { ...b.modulos, [clave]: valor } }));
  }
  descartar() {
    this.borrador.set(structuredClone(this.guardada()));
    this.motivo.set('');
    this.errorGuardar.set('');
  }

  async guardar() {
    const b = this.borrador();
    if (!b || !this.puedeGuardar()) return;
    this.guardando.set(true);
    this.errorGuardar.set('');
    try {
      const r = await this.svc.guardar(b, this.motivo().trim());
      this.guardada.set(r);
      this.borrador.set(structuredClone(r));
      this.motivo.set('');
      this.listo.set('Configuración guardada.');
      const h = await this.svc.obtener().catch(() => null);
      if (h) this.historial.set(h.historial);
    } catch (err) {
      this.errorGuardar.set(apiErrorMessage(err));
    } finally {
      this.guardando.set(false);
    }
  }

  /** Valor para <input type="datetime-local"> en hora local. */
  local(iso: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  fecha(f: string) { const d = new Date(f); return isNaN(d.getTime()) ? f : fechaHora.format(d); }
}
