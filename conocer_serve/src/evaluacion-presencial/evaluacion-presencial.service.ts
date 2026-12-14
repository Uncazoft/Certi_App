import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import { ADMIN_ROLES } from '../common/roles';
import { leerTodo } from '../common/leer-todo';

type JwtUser = { id: string; role: string };
type Fila = Record<string, any>;

export type EstadoAsistencia = 'presente' | 'tarde' | 'ausente';

export interface RegistroAsistencia {
  fecha: string;            // YYYY-MM-DD del día de evaluación
  estado: EstadoAsistencia;
  hora: string | null;      // HH:mm de llegada (opcional)
  nota: string | null;
  /** Cuándo se tomó en el dispositivo (puede ser antes, si se capturó sin conexión). */
  capturado_at: string;
  registrado_at: string;
  registrado_por: string;
}

/** Estados de expediente en los que ya no hay evaluación presencial. */
const CERRADOS = ['CANCELADO', 'CIERRE'];
/** Ids por consulta `in(...)`. */
const LOTE = 150;
/** Días hacia adelante que se ofrecen como "próximas fechas". */
const DIAS_PROXIMOS = 21;
/** Firma guardada: tamaño máximo del dataURL (≈ 300 KB). */
const MAX_FIRMA = 400_000;

const soloFecha = (f: string | null | undefined) => (f ? String(f).slice(0, 10) : null);

/**
 * Evaluación presencial del evaluador: quién se evalúa cada día, pase de
 * lista por expediente y firma guardada.
 *
 * Reemplaza la "Asistencia" heredada (sesiones/inscripciones del LMS), que
 * no revisaba si la sesión era del evaluador. Aquí todo pasa por el
 * expediente: solo su evaluador asignado (o la administración) registra.
 * La asistencia se guarda dentro del plan acordado
 * (evaluation_plans.criteria.asistencia), así que no requiere migración.
 */
@Injectable()
export class EvaluacionPresencialService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly audit: AuditLogsService,
    private readonly config: ConfiguracionService,
  ) {}

  /** Opciones que dependen de la configuración global (sin conexión, firma guardada). */
  async opciones() {
    const { modulos } = await this.config.obtener();
    return { sinConexion: modulos.evaluacionSinConexion, firmaGuardada: modulos.firmaGuardada };
  }

  /**
   * Candidatos que se evalúan en `fecha` (según su plan) y las próximas
   * fechas con evaluaciones, para elegir el día.
   */
  async dia(user: JwtUser, fecha: string) {
    this.requireEvaluadorOAdmin(user);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new BadRequestException('Fecha no válida (AAAA-MM-DD).');

    const { filas: procesos, error } = await leerTodo<Fila>(() => {
      let q = this.supabase.admin.from('certification_processes')
        .select('id, folio, status, evaluator_id, group_id, estandares ( codigo, nombre ), participants ( full_name, email )')
        .order('created_at', { ascending: true });
      if (!ADMIN_ROLES.includes(user.role)) q = q.eq('evaluator_id', user.id);
      return q;
    });
    if (error) throw new ConflictException(error);
    const abiertos = procesos.filter((p) => !CERRADOS.includes(p.status));
    const porId = new Map(abiertos.map((p) => [p.id as string, p]));
    const ids = [...porId.keys()];

    const planes: Fila[] = [];
    const fotos = new Map<string, number>();
    for (let i = 0; i < ids.length; i += LOTE) {
      const lote = ids.slice(i, i + LOTE);
      const [{ data: pl, error: e1 }, { data: ev }] = await Promise.all([
        this.supabase.admin.from('evaluation_plans')
          .select('process_id, status, planned_start, location, modality, criteria').in('process_id', lote),
        this.supabase.admin.from('evidences').select('process_id, captured_at, created_at')
          .in('process_id', lote).eq('evidence_type', 'foto_evaluacion'),
      ]);
      if (e1) throw new ConflictException(e1.message);
      planes.push(...(pl ?? []));
      for (const f of ev ?? []) {
        if (soloFecha(f.captured_at ?? f.created_at) === fecha) fotos.set(f.process_id, (fotos.get(f.process_id) ?? 0) + 1);
      }
    }

    const fechaDe = (pl: Fila) => soloFecha(pl.criteria?.evaluacion?.fecha) ?? soloFecha(pl.planned_start);
    const hoy = new Date().toISOString().slice(0, 10);
    const limite = new Date(Date.now() + DIAS_PROXIMOS * 86_400_000).toISOString().slice(0, 10);
    const proximas = new Map<string, number>();
    for (const pl of planes) {
      const f = fechaDe(pl);
      if (f && f >= hoy && f <= limite && ['propuesto', 'aprobado'].includes(pl.status)) proximas.set(f, (proximas.get(f) ?? 0) + 1);
    }

    const candidatos = planes
      .filter((pl) => fechaDe(pl) === fecha)
      .map((pl) => {
        const p = porId.get(pl.process_id)!;
        const registro = ((pl.criteria?.asistencia ?? []) as RegistroAsistencia[]).find((a) => a.fecha === fecha) ?? null;
        return {
          process_id: pl.process_id,
          folio: p.folio,
          candidato: p.participants?.full_name ?? null,
          correo: p.participants?.email ?? null,
          estandar: p.estandares ?? null,
          plan: pl.status as string,
          lugar: pl.criteria?.evaluacion?.lugar || pl.location || null,
          horario: pl.criteria?.evaluacion?.horario || null,
          modalidad: pl.modality ?? null,
          asistencia: registro,
          fotos: fotos.get(pl.process_id) ?? 0,
          grupo_id: (p.group_id as string | null) ?? null,
        };
      })
      .sort((a, b) => (a.horario ?? '99').localeCompare(b.horario ?? '99') || (a.candidato ?? '').localeCompare(b.candidato ?? ''));

    // En un grupo, las fotos de la evaluación se suben una vez para todo el grupo.
    const grupos = await this.gruposDelDia(candidatos.map((c) => c.grupo_id), fecha, user);

    return {
      fecha,
      candidatos,
      grupos,
      proximas: [...proximas].sort(([a], [b]) => a.localeCompare(b)).map(([f, total]) => ({ fecha: f, total })),
      opciones: await this.opciones(),
    };
  }

  /**
   * Pase de lista de un candidato en un día. Idempotente (se puede reenviar
   * tras capturarse sin conexión): si ya hay un registro capturado después,
   * se conserva el más reciente.
   */
  async registrarAsistencia(user: JwtUser, processId: string, dto: { fecha: string; estado: EstadoAsistencia; hora?: string; nota?: string; capturado_at?: string }) {
    const p = await this.procesoPropio(user, processId);
    if (CERRADOS.includes(p.status)) throw new ConflictException('Este expediente ya está cerrado.');
    const { data: plan } = await this.supabase.admin
      .from('evaluation_plans').select('process_id, status, criteria').eq('process_id', processId).maybeSingle();
    if (!plan) throw new ConflictException('El expediente no tiene plan de evaluación: la asistencia se toma el día acordado.');

    const ahora = new Date().toISOString();
    const capturado = dto.capturado_at && !isNaN(Date.parse(dto.capturado_at)) && Date.parse(dto.capturado_at) <= Date.now() + 60_000
      ? new Date(dto.capturado_at).toISOString() : ahora;
    const lista = [...((plan.criteria?.asistencia ?? []) as RegistroAsistencia[])];
    const i = lista.findIndex((a) => a.fecha === dto.fecha);
    if (i >= 0 && lista[i].capturado_at > capturado) {
      return { guardado: false, motivo: 'Ya había un registro más reciente de ese día.', asistencia: lista[i] };
    }
    const registro: RegistroAsistencia = {
      fecha: dto.fecha, estado: dto.estado, hora: dto.hora || null, nota: dto.nota?.trim() || null,
      capturado_at: capturado, registrado_at: ahora, registrado_por: user.id,
    };
    if (i >= 0) lista[i] = registro; else lista.push(registro);

    const { error } = await this.supabase.admin.from('evaluation_plans')
      .update({ criteria: { ...(plan.criteria ?? {}), asistencia: lista } }).eq('process_id', processId);
    if (error) throw new ConflictException('No se pudo guardar la asistencia: ' + error.message);

    await this.audit.log({
      user_id: user.id, action: 'ASISTENCIA_REGISTRADA', entity: 'certification_processes', entityid: processId,
      old_data: i >= 0 ? { estado: lista[i] === registro ? null : lista[i].estado } : undefined,
      metadata: { fecha: dto.fecha, estado: dto.estado, hora: registro.hora, sin_conexion: capturado !== ahora },
    });
    return { guardado: true, asistencia: registro };
  }

  // ── Firma guardada ──────────────────────────────────────────────────────

  async miFirma(user: JwtUser) {
    await this.requireFirmaGuardada(user);
    const { data, error } = await this.supabase.admin
      .from('users').select('firma_guardada, firma_guardada_at').eq('id', user.id).maybeSingle();
    if (error) throw this.errorFirma(error);
    return { firma: data?.firma_guardada ?? null, guardada_at: data?.firma_guardada_at ?? null };
  }

  async guardarFirma(user: JwtUser, firma: string) {
    await this.requireFirmaGuardada(user);
    if (!/^data:image\/(png|jpeg);base64,/.test(firma)) throw new BadRequestException('La firma debe ser una imagen.');
    if (firma.length > MAX_FIRMA) throw new BadRequestException('La firma es demasiado grande.');
    const ahora = new Date().toISOString();
    const { error } = await this.supabase.admin
      .from('users').update({ firma_guardada: firma, firma_guardada_at: ahora }).eq('id', user.id);
    if (error) throw this.errorFirma(error);
    await this.audit.log({ user_id: user.id, action: 'FIRMA_GUARDADA', entity: 'users', entityid: user.id });
    return { firma, guardada_at: ahora };
  }

  async borrarFirma(user: JwtUser) {
    // Borrar siempre se permite, aunque la opción se haya apagado después.
    this.requireEvaluadorOAdmin(user);
    const { error } = await this.supabase.admin
      .from('users').update({ firma_guardada: null, firma_guardada_at: null }).eq('id', user.id);
    if (error) throw this.errorFirma(error);
    await this.audit.log({ user_id: user.id, action: 'FIRMA_ELIMINADA', entity: 'users', entityid: user.id });
    return { message: 'Firma guardada eliminada.' };
  }

  /** Grupos de los candidatos del día, con las fotos de evaluación que ya se subieron ese día. */
  private async gruposDelDia(ids: (string | null)[], fecha: string, user: JwtUser) {
    const unicos = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unicos.length) return [];
    const [{ data: grupos }, { data: fotos }] = await Promise.all([
      this.supabase.admin.from('groups').select('id, name, evaluator_id').in('id', unicos),
      this.supabase.admin.from('group_evidences').select('group_id, subido_at')
        .in('group_id', unicos).eq('tipo', 'foto_evaluacion'),
    ]);
    const cuenta = new Map<string, number>();
    for (const f of fotos ?? []) if (soloFecha(f.subido_at) === fecha) cuenta.set(f.group_id, (cuenta.get(f.group_id) ?? 0) + 1);
    return (grupos ?? []).map((g) => ({
      id: g.id as string,
      nombre: (g.name as string | null) ?? 'Grupo',
      fotos: cuenta.get(g.id) ?? 0,
      // Solo el evaluador del grupo sube su evidencia.
      puede_subir: user.role === 'EVALUADOR' && g.evaluator_id === user.id,
    })).sort((a, b) => a.nombre.localeCompare(b.nombre));
  }

  // ── Ayudantes ───────────────────────────────────────────────────────────

  private requireEvaluadorOAdmin(user: JwtUser) {
    if (user.role !== 'EVALUADOR' && !ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Solo el evaluador o la administración.');
    }
  }

  private async requireFirmaGuardada(user: JwtUser) {
    this.requireEvaluadorOAdmin(user);
    if (!(await this.opciones()).firmaGuardada) {
      throw new ForbiddenException('La firma guardada no está habilitada. La administración puede encenderla en Configuración.');
    }
  }

  private async procesoPropio(user: JwtUser, processId: string) {
    const { data: p } = await this.supabase.admin
      .from('certification_processes').select('id, status, evaluator_id').eq('id', processId).maybeSingle();
    if (!p) throw new NotFoundException('Expediente no encontrado.');
    if (!ADMIN_ROLES.includes(user.role) && !(user.role === 'EVALUADOR' && p.evaluator_id === user.id)) {
      throw new ForbiddenException('Solo el evaluador asignado o la administración pueden pasar lista en este expediente.');
    }
    return p;
  }

  private errorFirma(error: { code?: string; message?: string }) {
    if (error.code === '42703' || error.code === 'PGRST204' || /firma_guardada/.test(error.message ?? '')) {
      return new ConflictException('Para usar la firma guardada hay que ejecutar antes la migración supabase_firma_guardada.sql.');
    }
    return new ConflictException('No se pudo actualizar la firma: ' + (error.message ?? ''));
  }
}
