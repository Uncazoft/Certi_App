import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import { ADMIN_ROLES } from '../common/roles';
import { leerTodo } from '../common/leer-todo';

type JwtUser = { id: string; role: string };
type Fila = Record<string, any>;

export type TipoEvento = 'evaluacion' | 'presentacion' | 'actividad' | 'sesion';

const TIPO_SESION: Record<string, string> = {
  alineacion: 'Alineación', diagnostico: 'Diagnóstico', evaluacion: 'Evaluación', resultados: 'Resultados', otra: 'Sesión',
};

export interface EventoCalendario {
  id: string;
  tipo: TipoEvento;
  fecha: string;                // AAAA-MM-DD
  horario: string | null;
  lugar: string | null;
  titulo: string;
  detalle: string | null;
  process_id: string;
  folio: string;
  candidato: string | null;
  evaluador: string | null;
  estandar: string | null;
  /** propuesto = el candidato aún no acepta el plan (la fecha puede cambiar). */
  plan: string;
}

/** Zona horaria de los centros de evaluación (para "mañana" y el .ics). */
const ZONA = process.env.ZONA_HORARIA || 'America/Mexico_City';
const CERRADOS = ['CANCELADO', 'CIERRE'];
const LOTE = 150;
/** Cada cuánto se revisan los recordatorios automáticos. */
const CADA_MS = 30 * 60_000;
/** Con cuántos días de anticipación se avisa al candidato. */
const AVISOS_DIAS = [7, 1];
const MAX_RANGO_DIAS = 400;

const soloFecha = (f: unknown) => (typeof f === 'string' && /^\d{4}-\d{2}-\d{2}/.test(f) ? f.slice(0, 10) : null);

/** AAAA-MM-DD en la zona de los centros, `dias` después de hoy. */
export function fechaEnZona(dias = 0, base = new Date()): string {
  const d = new Date(base.getTime() + dias * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/**
 * Calendario de evaluaciones (sale de los planes de evaluación, no hay tabla
 * aparte) y recordatorios automáticos al candidato antes de su evaluación.
 *
 * Los recordatorios no necesitan un servicio externo: el backend revisa cada
 * CADA_MS y cada aviso se crea una sola vez (clave en el payload), aunque
 * haya varias instancias o se reinicie. Se apagan desde Configuración.
 */
@Injectable()
export class CalendarioService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CalendarioService.name);
  private reloj: ReturnType<typeof setInterval> | null = null;
  private primera: ReturnType<typeof setTimeout> | null = null;
  private corriendo = false;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfiguracionService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.RECORDATORIOS === 'off') return;
    this.primera = setTimeout(() => void this.enviarRecordatorios(), 60_000);
    this.reloj = setInterval(() => void this.enviarRecordatorios(), CADA_MS);
    this.primera.unref?.();
    this.reloj.unref?.();
  }

  onModuleDestroy() {
    if (this.primera) clearTimeout(this.primera);
    if (this.reloj) clearInterval(this.reloj);
  }

  // ════════════════════════════════════════════════════════════════════════
  //  CALENDARIO
  // ════════════════════════════════════════════════════════════════════════

  async eventos(user: JwtUser, desde?: string, hasta?: string, evaluadorId?: string): Promise<EventoCalendario[]> {
    const d = soloFecha(desde) ?? fechaEnZona(-31);
    const h = soloFecha(hasta) ?? fechaEnZona(92);
    if (d > h) throw new BadRequestException('El rango de fechas no es válido.');
    if ((Date.parse(h) - Date.parse(d)) / 86_400_000 > MAX_RANGO_DIAS) throw new BadRequestException('El rango máximo es de un año.');
    if (evaluadorId && !/^[0-9a-f-]{36}$/i.test(evaluadorId)) throw new BadRequestException('Evaluador no válido.');

    const procesos = await this.procesosDe(user, evaluadorId);
    const [planes, sesiones] = await Promise.all([
      this.planesDe(procesos.map((p) => p.id)),
      this.sesionesDe(user, procesos, d, h, evaluadorId),
    ]);
    const porId = new Map(procesos.map((p) => [p.id as string, p]));
    return planes
      .flatMap((pl) => this.eventosDelPlan(pl, porId.get(pl.process_id)!))
      .concat(sesiones)
      .filter((e) => e.fecha >= d && e.fecha <= h)
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.horario ?? '99').localeCompare(b.horario ?? '99'));
  }

  /** Archivo .ics (iCalendar) para Google Calendar, Outlook o el calendario del teléfono. */
  async ics(user: JwtUser): Promise<string> {
    const eventos = (await this.eventos(user, fechaEnZona(-7), fechaEnZona(180))).filter((e) => e.tipo !== 'actividad');
    const ahora = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const lineas = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CertiApp//Evaluaciones//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'X-WR-CALNAME:CertiApp · Evaluaciones', `X-WR-TIMEZONE:${ZONA}`,
    ];
    for (const e of eventos) {
      const [hIni, hFin] = horas(e.horario);
      const dia = e.fecha.replace(/-/g, '');
      lineas.push('BEGIN:VEVENT', `UID:${e.id}@certiapp`, `DTSTAMP:${ahora}`);
      if (hIni) {
        lineas.push(`DTSTART;TZID=${ZONA}:${dia}T${hIni}00`, `DTEND;TZID=${ZONA}:${dia}T${hFin ?? sumarHora(hIni)}00`);
      } else {
        const sig = new Date(Date.parse(e.fecha) + 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
        lineas.push(`DTSTART;VALUE=DATE:${dia}`, `DTEND;VALUE=DATE:${sig}`);
      }
      lineas.push(`SUMMARY:${esc(e.titulo)}`);
      if (e.lugar) lineas.push(`LOCATION:${esc(e.lugar)}`);
      lineas.push(`DESCRIPTION:${esc([e.detalle, e.folio ? `Expediente ${e.folio}` : null, e.plan === 'propuesto' ? 'Plan aún no aceptado: la fecha puede cambiar.' : null].filter(Boolean).join('\n'))}`);
      if (e.plan === 'propuesto') lineas.push('STATUS:TENTATIVE');
      lineas.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P1D', `DESCRIPTION:${esc(e.titulo)}`, 'END:VALARM', 'END:VEVENT');
    }
    lineas.push('END:VCALENDAR');
    // RFC 5545: CRLF y líneas de máximo 75 octetos.
    return lineas.map(plegar).join('\r\n') + '\r\n';
  }

  // ════════════════════════════════════════════════════════════════════════
  //  RECORDATORIOS AUTOMÁTICOS
  // ════════════════════════════════════════════════════════════════════════

  /** Una vuelta: avisa a candidatos (7 días y 1 día antes) y al evaluador (su agenda de mañana). */
  async enviarRecordatorios(): Promise<{ candidatos: number; evaluadores: number }> {
    if (this.corriendo) return { candidatos: 0, evaluadores: 0 };
    this.corriendo = true;
    let candidatos = 0, evaluadores = 0;
    try {
      const { modulos } = await this.config.obtener();
      if (!modulos.recordatoriosCandidato) return { candidatos, evaluadores };

      const objetivos = new Map(AVISOS_DIAS.map((d) => [fechaEnZona(d), d]));
      const { filas: procesos } = await leerTodo<Fila>(() => this.supabase.admin.from('certification_processes')
        // '*' en vez de columnas: incluye inscripcion_estado si ya se corrió su migración.
        .select('*, participants ( full_name, user_id ), estandares ( codigo ), users:evaluator_id ( full_name )')
        .order('created_at', { ascending: true }));
      // Una inscripción suspendida no recibe recordatorios.
      const abiertos = procesos.filter((p) => !CERRADOS.includes(p.status) && p.inscripcion_estado !== 'suspendida');
      const porId = new Map(abiertos.map((p) => [p.id as string, p]));
      const planes = await this.planesDe([...porId.keys()]);
      const manana = fechaEnZona(1);
      const agendaEvaluador = new Map<string, string[]>();

      for (const pl of planes) {
        const p = porId.get(pl.process_id);
        if (!p) continue;
        for (const e of this.eventosDelPlan(pl, p).filter((x) => x.tipo !== 'actividad')) {
          const dias = objetivos.get(e.fecha);
          const uid = p.participants?.user_id;
          if (dias !== undefined && uid && pl.status === 'aprobado') {
            const creado = await this.avisarUnaVez(uid, `recordatorio:${e.id}:${e.fecha}:${dias}`, {
              type: 'RECORDATORIO',
              title: e.tipo === 'evaluacion'
                ? (dias === 1 ? 'Tu evaluación es mañana' : `Tu evaluación es en ${dias} días`)
                : (dias === 1 ? 'Mañana te presentan tus resultados' : `Presentación de resultados en ${dias} días`),
              message: [
                [e.horario, e.lugar].filter(Boolean).join(' · ') || 'Revisa los detalles en tu expediente.',
                e.tipo === 'evaluacion' ? this.queLlevar(pl) : null,
              ].filter(Boolean).join(' '),
              payload: { process_id: e.process_id, etapa: e.tipo === 'evaluacion' ? 'PREPARACION_EVALUACION' : 'PRESENTACION_RESULTADOS', automatico: true },
            });
            if (creado) candidatos++;
          }
          if (e.fecha === manana && e.tipo === 'evaluacion' && p.evaluator_id) {
            agendaEvaluador.set(p.evaluator_id, [...(agendaEvaluador.get(p.evaluator_id) ?? []), `${e.horario ? e.horario + ' ' : ''}${e.candidato ?? e.folio}`]);
          }
        }
      }

      for (const [evaluadorId, lista] of agendaEvaluador) {
        const creado = await this.avisarUnaVez(evaluadorId, `agenda:${evaluadorId}:${manana}`, {
          type: 'RECORDATORIO',
          title: lista.length === 1 ? 'Mañana evalúas a 1 candidato' : `Mañana evalúas a ${lista.length} candidatos`,
          message: lista.slice(0, 6).join(' · ') + (lista.length > 6 ? ` y ${lista.length - 6} más.` : '.'),
          payload: { tab: 'presencial', automatico: true },
        });
        if (creado) evaluadores++;
      }
      if (candidatos || evaluadores) this.logger.log(`Recordatorios enviados: ${candidatos} a candidatos, ${evaluadores} a evaluadores.`);
    } catch (err) {
      this.logger.error('No se pudieron revisar los recordatorios: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      this.corriendo = false;
    }
    return { candidatos, evaluadores };
  }

  /** Para el super admin: correr una vuelta ahora (p. ej. después de encender la opción). */
  async enviarAhora(user: JwtUser) {
    if (user.role !== 'SUPER_ADMIN') throw new ForbiddenException('Solo el Super Admin.');
    return this.enviarRecordatorios();
  }

  // ════════════════════════════════════════════════════════════════════════

  private queLlevar(pl: Fila): string | null {
    const req = ((pl.criteria?.requerimientos ?? []) as { cantidad?: string; requerimiento?: string }[])
      .filter((r) => r.requerimiento?.trim()).map((r) => `${r.cantidad ? r.cantidad + ' ' : ''}${r.requerimiento!.trim()}`);
    if (!req.length) return null;
    const quien = pl.criteria?.responsable_insumos;
    return `${quien && quien !== 'Candidato' ? `Insumos a cargo de: ${quien}.` : 'Lleva:'} ${req.slice(0, 5).join(', ')}${req.length > 5 ? '…' : '.'}`;
  }

  private async avisarUnaVez(userId: string, clave: string, aviso: { type: string; title: string; message: string; payload: Record<string, unknown> }) {
    const { data: previo, error } = await this.supabase.admin.from('notifications')
      .select('id').eq('target_user_id', userId).eq('payload->>clave', clave).limit(1);
    if (error) throw new ConflictException(error.message);
    if (previo?.length) return false;
    await this.notifications.notifyUser(userId, { ...aviso, payload: { ...aviso.payload, clave } });
    return true;
  }

  private eventosDelPlan(pl: Fila, p: Fila): EventoCalendario[] {
    if (!p || !['propuesto', 'aprobado'].includes(pl.status)) return [];
    const c = pl.criteria ?? {};
    const base = {
      process_id: pl.process_id, folio: p.folio, candidato: p.participants?.full_name ?? null,
      evaluador: p.users?.full_name ?? null, estandar: p.estandares?.codigo ?? null, plan: pl.status as string,
    };
    const quien = base.candidato ?? base.folio;
    const r: EventoCalendario[] = [];
    const fEval = soloFecha(c.evaluacion?.fecha) ?? soloFecha(pl.planned_start);
    if (fEval) {
      r.push({ ...base, id: `${pl.process_id}-evaluacion`, tipo: 'evaluacion', fecha: fEval,
        horario: c.evaluacion?.horario || null, lugar: c.evaluacion?.lugar || pl.location || null,
        titulo: `Evaluación ${base.estandar ?? ''} · ${quien}`.replace('  ', ' '), detalle: pl.modality ? `Modalidad: ${pl.modality}` : null });
    }
    const fPres = soloFecha(c.presentacion?.fecha);
    if (fPres) {
      r.push({ ...base, id: `${pl.process_id}-presentacion`, tipo: 'presentacion', fecha: fPres,
        horario: c.presentacion?.horario || null, lugar: c.presentacion?.lugar || null,
        titulo: `Presentación de resultados · ${quien}`, detalle: null });
    }
    // Actividades del plan con fecha distinta a la evaluación: una por día.
    const porDia = new Map<string, string[]>();
    for (const a of (c.actividades ?? []) as { fecha?: string; descripcion?: string }[]) {
      const f = soloFecha(a.fecha);
      if (f && f !== fEval) porDia.set(f, [...(porDia.get(f) ?? []), a.descripcion ?? 'Actividad']);
    }
    for (const [f, acts] of porDia) {
      r.push({ ...base, id: `${pl.process_id}-actividad-${f}`, tipo: 'actividad', fecha: f, horario: null, lugar: null,
        titulo: `${acts.length === 1 ? 'Actividad' : acts.length + ' actividades'} · ${quien}`, detalle: acts.join(' · ') });
    }
    return r;
  }

  private async procesosDe(user: JwtUser, evaluadorId?: string): Promise<Fila[]> {
    const columnas = 'id, folio, status, evaluator_id, group_id, participants ( full_name, user_id ), estandares ( codigo ), users:evaluator_id ( full_name )';
    let filtro: (q: any) => any;
    if (ADMIN_ROLES.includes(user.role)) {
      filtro = (q) => (evaluadorId ? q.eq('evaluator_id', evaluadorId) : q);
    } else if (user.role === 'EVALUADOR') {
      filtro = (q) => q.eq('evaluator_id', user.id);
    } else if (user.role === 'CANDIDATO') {
      const { data: part } = await this.supabase.admin.from('participants').select('id').eq('user_id', user.id).maybeSingle();
      if (!part) return [];
      filtro = (q) => q.eq('participant_id', part.id);
    } else {
      throw new ForbiddenException('Sin calendario para este rol.');
    }
    const { filas, error } = await leerTodo<Fila>(() => filtro(this.supabase.admin.from('certification_processes').select(columnas).order('created_at').order('id')));
    if (error) throw new ConflictException(error);
    return filas.filter((p) => !CERRADOS.includes(p.status));
  }

  /**
   * Sesiones de los grupos (Fase 6): las de los grupos de sus expedientes y,
   * para el evaluador, las de los grupos que lleva. La administración ve
   * todas (o las del evaluador filtrado). Las canceladas no salen.
   */
  private async sesionesDe(user: JwtUser, procesos: Fila[], d: string, h: string, evaluadorId?: string): Promise<EventoCalendario[]> {
    const esAdmin = ADMIN_ROLES.includes(user.role);
    let q = this.supabase.admin.from('sessions')
      .select('*, groups ( name, sede, courses ( code ), users ( full_name ) )')
      .gte('session_date', d).lte('session_date', h);
    if (!esAdmin || evaluadorId) {
      const ids = new Set(procesos.map((p) => p.group_id).filter(Boolean) as string[]);
      const evaluador = esAdmin ? evaluadorId : user.role === 'EVALUADOR' ? user.id : null;
      if (evaluador) {
        const { data } = await this.supabase.admin.from('groups').select('id').eq('evaluator_id', evaluador);
        for (const g of data ?? []) ids.add(g.id);
      }
      if (!ids.size) return [];
      // shortcut: hasta 300 grupos en el filtro (largo de la URL); si alguien lleva más, leer por lotes.
      q = q.in('group_id', [...ids].slice(0, 300));
    }
    const { data, error } = await q;
    if (error) throw new ConflictException(error.message);
    return (data ?? []).filter((s: Fila) => !s.cancelada).map((s: Fila): EventoCalendario => {
      const g = s.groups ?? {};
      const hora = (t: string | null) => (t ? String(t).slice(0, 5) : null);
      return {
        id: `sesion-${s.id}`, tipo: 'sesion', fecha: String(s.session_date).slice(0, 10),
        horario: [hora(s.start_time), hora(s.end_time)].filter(Boolean).join(' - ') || null,
        lugar: s.lugar ?? g.sede ?? null,
        titulo: `${TIPO_SESION[s.tipo] ?? 'Sesión'} · ${g.name ?? 'Grupo'}`,
        detalle: s.topic ?? null,
        process_id: '', folio: '', candidato: null,
        evaluador: g.users?.full_name ?? null, estandar: g.courses?.code ?? null, plan: 'aprobado',
      };
    });
  }

  private async planesDe(ids: string[]): Promise<Fila[]> {
    const r: Fila[] = [];
    for (let i = 0; i < ids.length; i += LOTE) {
      const { data, error } = await this.supabase.admin.from('evaluation_plans')
        .select('process_id, status, planned_start, location, modality, criteria').in('process_id', ids.slice(i, i + LOTE));
      if (error) throw new ConflictException(error.message);
      r.push(...(data ?? []));
    }
    return r;
  }
}

/** "9:00 - 13:30", "09:00 a 14:00", "10:00" → ['0900', '1330'] */
function horas(horario: string | null): [string | null, string | null] {
  const m = (horario ?? '').match(/(\d{1,2}):(\d{2})/g);
  if (!m?.length) return [null, null];
  const f = (t: string) => { const [h, mi] = t.split(':'); return h.padStart(2, '0') + mi; };
  return [f(m[0]), m[1] ? f(m[1]) : null];
}
function sumarHora(hhmm: string): string {
  const h = Math.min(23, Number(hhmm.slice(0, 2)) + 2);
  return String(h).padStart(2, '0') + hhmm.slice(2);
}
/** Pliega una línea a 75 octetos (RFC 5545). */
function plegar(linea: string): string {
  const bytes = Buffer.from(linea, 'utf8');
  if (bytes.length <= 75) return linea;
  const partes: string[] = [];
  let actual = '';
  for (const ch of linea) {
    if (Buffer.byteLength(actual + ch, 'utf8') > (partes.length ? 74 : 75)) { partes.push(actual); actual = ''; }
    actual += ch;
  }
  partes.push(actual);
  return partes.join('\r\n ');
}
