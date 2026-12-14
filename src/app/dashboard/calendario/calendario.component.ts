import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { CalendarioService, EventoCalendario, TipoEvento } from '../../core/services/calendario.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { enlaceGoogleCalendar } from '../../core/utils/google-calendar';
import { DestinoInicio } from '../inicio/inicio-candidato.component';

interface Dia { fecha: string; numero: number; delMes: boolean; hoy: boolean; eventos: EventoCalendario[] }

const TIPOS: { id: TipoEvento; etiqueta: string }[] = [
  { id: 'evaluacion', etiqueta: 'Evaluación' },
  { id: 'presentacion', etiqueta: 'Presentación de resultados' },
  { id: 'actividad', etiqueta: 'Otras actividades del plan' },
  { id: 'sesion', etiqueta: 'Sesiones de grupo' },
];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIAS_SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Calendario de evaluaciones: sale de los planes (evaluación, presentación
 * de resultados y actividades con fecha). Vista de mes con el detalle del día,
 * filtros por tipo (y por evaluador para la administración) y enlace a Google
 * Calendar por evento.
 */
@Component({
  selector: 'app-calendario',
  standalone: true,
  templateUrl: './calendario.component.html',
  styleUrl: './calendario.component.css',
})
export class CalendarioComponent implements OnInit {
  private readonly svc = inject(CalendarioService);

  /** Pestaña donde se abre el expediente (según el rol). */
  tabExpediente = input('mis-procesos');
  /** La administración ve a todos los evaluadores y puede filtrar. */
  esAdmin = input(false);
  ir = output<DestinoInicio>();

  readonly tipos = TIPOS;
  readonly diasSemana = DIAS_SEMANA;
  readonly hoy = iso(new Date());
  mes = signal(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  eventos = signal<EventoCalendario[]>([]);
  cargando = signal(true);
  error = signal('');
  seleccionado = signal(iso(new Date()));
  visibles = signal<ReadonlySet<TipoEvento>>(new Set(['evaluacion', 'presentacion', 'actividad', 'sesion']));
  evaluador = signal('');
  aviso = signal('');

  titulo = computed(() => this.mes().toLocaleDateString('es-MX', { month: 'long', year: 'numeric' }));
  evaluadores = computed(() => [...new Set(this.eventos().map(e => e.evaluador).filter(Boolean) as string[])].sort());
  filtrados = computed(() => this.eventos().filter(e =>
    this.visibles().has(e.tipo) && (!this.evaluador() || e.evaluador === this.evaluador())));

  /** 6 semanas de lunes a domingo alrededor del mes. */
  semanas = computed<Dia[][]>(() => {
    const m = this.mes();
    const inicio = new Date(m);
    inicio.setDate(1 - ((m.getDay() + 6) % 7));
    const porDia = new Map<string, EventoCalendario[]>();
    for (const e of this.filtrados()) porDia.set(e.fecha, [...(porDia.get(e.fecha) ?? []), e]);
    const semanas: Dia[][] = [];
    const d = new Date(inicio);
    for (let s = 0; s < 6; s++) {
      const semana: Dia[] = [];
      for (let i = 0; i < 7; i++) {
        const f = iso(d);
        semana.push({ fecha: f, numero: d.getDate(), delMes: d.getMonth() === m.getMonth(), hoy: f === this.hoy, eventos: porDia.get(f) ?? [] });
        d.setDate(d.getDate() + 1);
      }
      semanas.push(semana);
    }
    return semanas;
  });

  delDia = computed(() => this.filtrados().filter(e => e.fecha === this.seleccionado()));
  /** Lo que viene (desde hoy), al pie de la agenda. */
  proximos = computed(() => this.filtrados().filter(e => e.fecha >= this.hoy).slice(0, 6));
  totalMes = computed(() => {
    const m = this.mes();
    const pref = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
    return this.filtrados().filter(e => e.fecha.startsWith(pref) && e.tipo === 'evaluacion').length;
  });

  async ngOnInit() { await this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    const m = this.mes();
    // Un mes antes y dos después: moverse entre meses cercanos no vuelve a pedir datos.
    const desde = iso(new Date(m.getFullYear(), m.getMonth() - 1, 1));
    const hasta = iso(new Date(m.getFullYear(), m.getMonth() + 3, 0));
    try { this.eventos.set(await this.svc.eventos(desde, hasta)); }
    catch (e) { this.error.set(apiErrorMessage(e)); }
    finally { this.cargando.set(false); }
  }

  async moverMes(delta: number) {
    const m = this.mes();
    this.mes.set(new Date(m.getFullYear(), m.getMonth() + delta, 1));
    await this.cargar();
  }
  async irAHoy() {
    this.seleccionado.set(this.hoy);
    const n = new Date();
    if (this.mes().getMonth() !== n.getMonth() || this.mes().getFullYear() !== n.getFullYear()) {
      this.mes.set(new Date(n.getFullYear(), n.getMonth(), 1));
      await this.cargar();
    }
  }

  alternarTipo(t: TipoEvento) {
    this.visibles.update(s => { const n = new Set(s); if (n.has(t)) n.delete(t); else n.add(t); return n; });
  }

  abrir(e: EventoCalendario) {
    if (!e.process_id || !this.tabExpediente()) return; // Sesión de grupo, o un rol sin expedientes que abrir.
    const etapa = e.tipo === 'presentacion' ? 'PRESENTACION_RESULTADOS' : 'PREPARACION_EVALUACION';
    this.ir.emit({ tab: this.tabExpediente(), exp: e.process_id, etapa });
  }

  /** Abre Google Calendar con el evento ya llenado (sin descargar archivos). */
  google(e: EventoCalendario) {
    const quien = [e.estandar, e.folio].filter(Boolean).join(' · ');
    return enlaceGoogleCalendar({ titulo: e.titulo, fecha: e.fecha, horario: e.horario, lugar: e.lugar, detalle: [e.detalle, quien].filter(Boolean).join('\n') });
  }

  fechaLarga(f: string) {
    const [a, m, d] = f.split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  diaNum(f: string) { return Number(f.slice(8, 10)); }
  mesCorto(f: string) { return MESES[Number(f.slice(5, 7)) - 1]; }
}
