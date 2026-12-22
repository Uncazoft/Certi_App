import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { randomInt } from 'crypto';
import { SupabaseService } from '../supabase/supabase.service';
import { CertificationsService } from '../certifications/certifications.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { CreateProgramDto } from './dto/create-program.dto';
import { CreateCourseDto } from './dto/create-course.dto';
import { CreateConvocatoriaDto, UpdateConvocatoriaDto } from './dto/convocatoria.dto';
import { CreateSessionDto, UpdateSessionDto, AsistenciaSesionDto } from './dto/create-session.dto';
import { fechaEnZona } from '../calendario/calendario.service';
import { ADMIN_ROLES, requireAdmin } from '../common/roles';

type JwtUser = { id: string; role: string };

/** Sin 0/O, 1/I/L: se dicta y se escribe sin confusiones. */
const ALFABETO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** El código de grupo es secreto: solo lo ve la administración. */
function sinCodigo<T extends Record<string, any>>(g: T, user: JwtUser): T {
  if (ADMIN_ROLES.includes(user.role) || !g || !('clave_inscripcion' in g)) return g;
  const { clave_inscripcion: _oculto, ...resto } = g;
  return resto as T;
}

@Injectable()
export class CoursesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly certifications: CertificationsService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  // ─── Guard helper ─────────────────────────────────────────────────────────

  /**
   * Un admin puede editar cualquier grupo; un EVALUADOR solo el grupo donde
   * él mismo es `groups.evaluator_id` — así puede llevar su grupo "como un
   * LMS" (nombre, fechas, cupo, sesiones) sin depender del admin para cada
   * detalle operativo.
   */
  private async assertAdminOrGroupEvaluador(groupId: string, user: JwtUser) {
    const { data: group, error } = await this.supabase.admin
      .from('groups').select('id, course_id, evaluator_id').eq('id', groupId)
      .single<{ id: string; course_id: string; evaluator_id: string | null }>();
    if (error || !group) throw new NotFoundException('Grupo no encontrado.');

    if (ADMIN_ROLES.includes(user.role)) return group;
    if (user.role === 'EVALUADOR' && group.evaluator_id === user.id) return group;
    throw new ForbiddenException('Solo el evaluador asignado a este grupo (o un admin) puede editarlo.');
  }

  /** Campos operativos que un EVALUADOR puede tocar de su grupo — no reasigna curso ni evaluador. */
  private pickEvaluadorEditableGroupFields(dto: Record<string, unknown>) {
    const allowed = ['name', 'code', 'start_date', 'end_date', 'capacity', 'status', 'sede', 'modalidad', 'horario'];
    const picked: Record<string, unknown> = {};
    for (const key of allowed) if (key in dto) picked[key] = dto[key];
    return picked;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  PROGRAMS
  // ════════════════════════════════════════════════════════════════════════════

  async listPrograms(user: JwtUser) {
    const { data, error } = await this.supabase.admin.from('programs').select('*').order('name');
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  async createProgram(dto: CreateProgramDto, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('programs')
      .insert({
        name: dto.name,
        description: dto.description ?? null,
      })
      .select('*').single();
    if (error) {
      console.error('Error creating program:', error);
      throw new ConflictException(`Error al crear programa: ${error.message}`);
    }
    return data;
  }

  async updateProgram(id: string, dto: Partial<CreateProgramDto>, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('programs').update({ ...dto, updated_at: new Date().toISOString() })
      .eq('id', id).select('*').single();
    if (error || !data) throw new NotFoundException('Programa no encontrado.');
    return data;
  }

  async deleteProgram(id: string, user: JwtUser) {
    requireAdmin(user);
    const { error, count } = await this.supabase.admin.from('programs').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new NotFoundException(error.message);
    if (!count) throw new NotFoundException('No se encontró el programa.');
    return { message: 'Programa eliminado.' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  COURSES
  // ════════════════════════════════════════════════════════════════════════════

  async listCourses(user: JwtUser) {
    const { data, error } = await this.supabase.admin
      .from('courses')
      .select(`
        *,
        programs ( id, name )
      `)
      .order('name');
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  async getCourse(id: string, user: JwtUser) {
    const { data, error } = await this.supabase.admin
      .from('courses')
      .select(`*, programs ( id, name ), groups ( *, users ( id, full_name ) )`)
      .eq('id', id).single();
    if (error || !data) throw new NotFoundException('Curso no encontrado.');
    return { ...data, groups: (data.groups ?? []).map((g: Record<string, any>) => sinCodigo(g, user)) };
  }

  async createCourse(dto: CreateCourseDto, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('courses')
      .insert({
        name:            dto.name,
        code:            dto.code,
        description:     dto.description ?? null,
        program_id:      dto.program_id ?? null,
        estandar_id:     dto.estandar_id,
        // `courses_duration_hours_check` exige > 0; si no se especifica
        // (p.ej. alta rápida desde "Preparación del curso"), usamos 1 como
        // valor mínimo válido — el admin puede editarlo después desde Cursos.
        duration_hours:  dto.duration_hours ?? 1,
        modality:        dto.modality ?? null,
        is_active:       true,
      })
      .select('*').single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  async updateCourse(id: string, dto: Partial<CreateCourseDto>, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('courses').update({ ...dto, updated_at: new Date().toISOString() })
      .eq('id', id).select('*').single();
    if (error || !data) throw new NotFoundException('Curso no encontrado.');
    return data;
  }

  async deleteCourse(id: string, user: JwtUser) {
    requireAdmin(user);
    const { error, count } = await this.supabase.admin.from('courses').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new NotFoundException(error.message);
    if (!count) throw new NotFoundException('No se encontró el curso.');
    await this.auditLogs.log({
      user_id: user.id,
      action: 'COURSE_DELETED', entity: 'courses', entityid: id,
    });
    return { message: 'Curso eliminado.' };
  }

  async toggleCourseActive(id: string, user: JwtUser) {
    requireAdmin(user);
    const { data: current } = await this.supabase.admin
      .from('courses').select('is_active').eq('id', id).single<{ is_active: boolean }>();
    if (!current) throw new NotFoundException('Curso no encontrado.');
    const { data, error } = await this.supabase.admin
      .from('courses').update({ is_active: !current.is_active, updated_at: new Date().toISOString() })
      .eq('id', id).select('*').single();
    if (error || !data) throw new NotFoundException('Error al actualizar curso.');
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  EVALUADORES ELEGIBLES
  //  Un usuario puede ser asignado como evaluador de un curso únicamente si:
  //   1) Tiene el rol EVALUADOR y está activo.
  //   2) Cuenta con la credencial general de evaluador vigente.
  //   3) Cuenta con la certificación vigente del estándar/curso (code) que evaluará.
  // ════════════════════════════════════════════════════════════════════════════

  async getEligibleEvaluators(courseId: string, user: JwtUser) {
    const { data: course, error: courseErr } = await this.supabase.admin
      .from('courses')
      .select('id, code')
      .eq('id', courseId)
      .single<{ id: string; code: string }>();
    if (courseErr || !course) throw new NotFoundException('Curso no encontrado.');

    const { data: evaluators, error } = await this.supabase.admin
      .from('users')
      .select('id, full_name, email, phone')
      .eq('role', 'EVALUADOR')
      .eq('is_active', true);
    if (error) throw new NotFoundException(error.message);

    const [credentialHolders, standardHolders] = await Promise.all([
      this.certifications.getUsersWithEvaluatorCredential(),
      this.certifications.getUsersWithStandardCode(course.code),
    ]);

    return (evaluators ?? []).filter(
      (i: { id: string }) => credentialHolders.has(i.id) && standardHolders.has(i.id),
    );
  }

  private async assertEvaluatorEligible(courseId: string, evaluatorId: string, user: JwtUser) {
    const eligible = await this.getEligibleEvaluators(courseId, user);
    if (!eligible.some((i: { id: string }) => i.id === evaluatorId)) {
      throw new ConflictException(
        'El evaluador seleccionado no cuenta con las certificaciones requeridas (credencial de evaluador + certificación del curso) para este grupo.',
      );
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  GROUPS
  // ════════════════════════════════════════════════════════════════════════════

  async listGroups(courseId: string | null, user: JwtUser) {
    let q = this.supabase.admin
      .from('groups')
      .select(`
        *,
        courses ( * ),
        users ( id, full_name )
      `)
      .order('created_at', { ascending: false });
    if (courseId) q = q.eq('course_id', courseId);
    // El evaluador solo ve sus grupos; el resto de roles no-admin, solo los
    // abiertos para inscribirse (ni archivados ni históricos).
    if (user.role === 'EVALUADOR') q = q.eq('evaluator_id', user.id);
    else if (!ADMIN_ROLES.includes(user.role)) q = q.is('archivado_at', null).eq('historico', false);
    const { data, error } = await q;
    if (error) throw new NotFoundException(error.message);
    return (data ?? [])
      // Los grupos de capacitación los inscribe la administración: no se ofrecen al candidato.
      .filter((g: Record<string, any>) => ADMIN_ROLES.includes(user.role) || user.role === 'EVALUADOR' || g.courses?.tipo !== 'capacitacion')
      .map((g: Record<string, any>) => {
        const visible = sinCodigo(g, user);
        if (user.role !== 'CANDIDATO') return visible;
        // El candidato solo elige grupo: la configuración interna no es suya.
        const { config: _c, etapas_visibles: _e, ...resto } = visible;
        return resto;
      });
  }

  /** Genera (o regenera) el código de inscripción del grupo; el anterior deja de servir. */
  async generarCodigo(id: string, user: JwtUser) {
    requireAdmin(user);
    for (let intento = 0; intento < 5; intento++) {
      const codigo = Array.from({ length: 8 }, () => ALFABETO_CODIGO[randomInt(ALFABETO_CODIGO.length)]).join('');
      const { data, error } = await this.supabase.admin
        .from('groups').update({ clave_inscripcion: codigo, updated_at: new Date().toISOString() })
        .eq('id', id).select('id, clave_inscripcion, updated_at').maybeSingle();
      if (!error && data) {
        await this.auditLogs.log({ user_id: user.id, action: 'CODIGO_GRUPO_GENERADO', entity: 'groups', entityid: id });
        return data;
      }
      if (!error && !data) throw new NotFoundException('Grupo no encontrado.');
      // 23505: el código ya lo tiene otro grupo; se intenta con otro.
      if (error?.code !== '23505') throw new ConflictException(error?.message ?? 'No se pudo generar el código.');
    }
    throw new ConflictException('No se pudo generar un código único. Intenta de nuevo.');
  }

  async createGroup(dto: { course_id: string; name: string; code?: string; evaluator_id?: string; start_date?: string; end_date?: string; capacity?: number; status?: string; sede?: string; modalidad?: string; horario?: string; visibilidad?: string; convocatoria_id?: string | null }, user: JwtUser) {
    requireAdmin(user);
    if (dto.evaluator_id) {
      await this.assertEvaluatorEligible(dto.course_id, dto.evaluator_id, user);
    }
    const { data, error } = await this.supabase.admin
      .from('groups')
      .insert({
        course_id:     dto.course_id,
        name:          dto.name,
        evaluator_id:  dto.evaluator_id ?? null,
        start_date:    dto.start_date ?? null,
        end_date:      dto.end_date ?? null,
        capacity:      dto.capacity ?? null,
        code:          dto.code ?? null,
        status:        dto.status ?? 'abierto',
        sede:          dto.sede ?? null,
        modalidad:     dto.modalidad ?? null,
        horario:       dto.horario ?? null,
        visibilidad:   dto.visibilidad ?? 'propia',
        ...(dto.convocatoria_id ? { convocatoria_id: dto.convocatoria_id } : {}),
      })
      .select('*').single();
    if (error) throw new ConflictException(error.message);
    await this.auditLogs.log({
      user_id: user.id, action: 'GRUPO_CREADO', entity: 'groups', entityid: data.id,
      metadata: { course_id: dto.course_id, name: dto.name },
    });
    return data;
  }

  async updateGroup(id: string, dto: Record<string, unknown>, user: JwtUser) {
    const group = await this.assertAdminOrGroupEvaluador(id, user);
    const isAdmin = ADMIN_ROLES.includes(user.role);

    // Un evaluador solo puede tocar los datos operativos de SU grupo — no
    // reasignar curso ni evaluador; eso sigue siendo exclusivo del admin.
    const payload = isAdmin ? dto : this.pickEvaluadorEditableGroupFields(dto);

    if (payload['evaluator_id']) {
      const courseId = (payload['course_id'] as string) ?? group.course_id;
      await this.assertEvaluatorEligible(courseId, payload['evaluator_id'] as string, user);
    }

    if (payload['capacity'] != null) await this.assertCupoNoMenorQueActivos(id, Number(payload['capacity']));
    if (payload['modalidad'] !== undefined) {
      // Un grupo de capacitación tiene la modalidad de su curso: presencial o en línea, nunca otra.
      const { data: curso } = await this.supabase.admin.from('courses').select('*').eq('id', group.course_id).maybeSingle();
      if (curso?.tipo === 'capacitacion' && payload['modalidad'] !== curso.modalidad_curso) {
        throw new ConflictException('La modalidad del grupo es la de su curso de capacitación y no se cambia.');
      }
    }

    const version = typeof dto['version'] === 'string' ? dto['version'] : null;
    delete payload['version'];
    let q = this.supabase.admin.from('groups').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', id);
    if (version) q = q.eq('updated_at', version);
    const { data, error } = await q.select('*').maybeSingle();
    if (error) throw new ConflictException(error.message);
    if (!data) {
      // ¿No existe o alguien lo cambió mientras se editaba?
      if (version) throw new ConflictException({ codigo: 'CONFLICTO_VERSION', message: 'Alguien más modificó este grupo mientras lo editabas. Recarga para ver sus cambios y vuelve a aplicar los tuyos.' });
      throw new NotFoundException('Grupo no encontrado.');
    }
    await this.auditLogs.log({
      user_id: user.id, action: 'GRUPO_EDITADO', entity: 'groups', entityid: id,
      metadata: { campos: Object.keys(payload) },
    });
    return data;
  }

  /** Expedientes del grupo que siguen contando para el cupo (todo menos cancelados). */
  async contarActivos(groupId: string): Promise<number> {
    const { count, error } = await this.supabase.admin
      .from('certification_processes').select('id', { count: 'exact', head: true })
      .eq('group_id', groupId).neq('status', 'CANCELADO');
    if (error) throw new ConflictException(error.message);
    return count ?? 0;
  }

  private async assertCupoNoMenorQueActivos(groupId: string, capacity: number) {
    const activos = await this.contarActivos(groupId);
    if (capacity < activos) {
      throw new ConflictException(`El cupo no puede ser menor que los ${activos} candidatos activos del grupo.`);
    }
  }

  /**
   * Archivar cierra el grupo: deja de aparecer para formar o inscribir, pero
   * conserva todo. Se puede desarchivar.
   */
  async archiveGroup(id: string, archivar: boolean, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('groups')
      .update({ archivado_at: archivar ? new Date().toISOString() : null, updated_at: new Date().toISOString() })
      .eq('id', id).select('*').single();
    if (error || !data) throw new NotFoundException('Grupo no encontrado.');
    await this.auditLogs.log({
      user_id: user.id, action: archivar ? 'GRUPO_ARCHIVADO' : 'GRUPO_DESARCHIVADO', entity: 'groups', entityid: id,
    });
    return data;
  }

  /** Solo se borra un grupo sin expedientes; uno con expedientes se archiva. */
  async deleteGroup(id: string, user: JwtUser) {
    requireAdmin(user);
    const { count } = await this.supabase.admin
      .from('certification_processes').select('id', { count: 'exact', head: true }).eq('group_id', id);
    if (count) {
      throw new ConflictException('Este grupo tiene expedientes: archívalo en lugar de eliminarlo.');
    }
    const { count: inscritos } = await this.supabase.admin
      .from('enrollments').select('id', { count: 'exact', head: true }).eq('group_id', id);
    if (inscritos) {
      throw new ConflictException('Este grupo tiene inscripciones de capacitación: archívalo en lugar de eliminarlo.');
    }
    // Las solicitudes que quedaron apuntando al grupo (intentos fallidos o
    // candidatos cancelados) se conservan, solo dejan de apuntar a él.
    const { error: solErr } = await this.supabase.admin.from('course_applications').update({ group_id: null }).eq('group_id', id);
    if (solErr) throw new ConflictException('No se pudieron liberar las solicitudes del grupo: ' + solErr.message);
    await this.supabase.admin.from('sessions').delete().eq('group_id', id);
    const { error, count: borrados } = await this.supabase.admin.from('groups').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new ConflictException('No se pudo eliminar el grupo: ' + error.message);
    if (!borrados) throw new NotFoundException('No se encontró el grupo.');
    await this.auditLogs.log({
      user_id: user.id,
      action: 'GROUP_DELETED', entity: 'groups', entityid: id,
    });
    return { message: 'Grupo eliminado.' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  CONVOCATORIAS — juntan los grupos de una misma campaña (Moodle: groupings)
  // ════════════════════════════════════════════════════════════════════════════

  async listConvocatorias(user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('convocatorias').select('*').order('created_at', { ascending: false });
    if (error) throw new ConflictException(error.message);
    return data ?? [];
  }

  async createConvocatoria(dto: CreateConvocatoriaDto, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('convocatorias')
      .insert({
        nombre: dto.nombre.trim(), descripcion: dto.descripcion?.trim() || null,
        inicio: dto.inicio ?? null, fin: dto.fin ?? null, created_by: user.id,
      })
      .select('*').single();
    if (error) throw new ConflictException(error.message);
    await this.auditLogs.log({ user_id: user.id, action: 'CONVOCATORIA_CREADA', entity: 'convocatorias', entityid: data.id });
    return data;
  }

  async updateConvocatoria(id: string, dto: UpdateConvocatoriaDto, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('convocatorias').update({ ...dto, ...(dto.nombre ? { nombre: dto.nombre.trim() } : {}) })
      .eq('id', id).select('*').single();
    if (error || !data) throw new NotFoundException('Convocatoria no encontrada.');
    await this.auditLogs.log({ user_id: user.id, action: 'CONVOCATORIA_EDITADA', entity: 'convocatorias', entityid: id, metadata: { campos: Object.keys(dto) } });
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  SESIONES DEL GRUPO Y ASISTENCIA (Fase 6; Moodle: mod_attendance)
  //  La administración y el evaluador del grupo crean sesiones y pasan lista.
  //  El evaluador solo ve y registra a sus propios candidatos del grupo.
  // ════════════════════════════════════════════════════════════════════════════

  async listSessions(groupId: string, user: JwtUser) {
    await this.assertAdminOrGroupEvaluador(groupId, user);
    const { data, error } = await this.supabase.admin
      .from('sessions').select('*').eq('group_id', groupId).order('session_date').order('start_time');
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  private assertHoras(inicio?: string | null, fin?: string | null) {
    if (inicio && fin && fin.slice(0, 5) <= inicio.slice(0, 5)) {
      throw new BadRequestException('La hora de fin debe ser después de la de inicio.');
    }
  }

  async createSession(dto: CreateSessionDto, user: JwtUser) {
    await this.assertAdminOrGroupEvaluador(dto.group_id, user);
    this.assertHoras(dto.start_time, dto.end_time);
    const { data, error } = await this.supabase.admin
      .from('sessions')
      .insert({
        group_id: dto.group_id, session_date: dto.session_date,
        start_time: dto.start_time ?? null, end_time: dto.end_time ?? null, topic: dto.topic?.trim() || null,
        // Solo si vienen: así crear una sesión simple no depende de la migración.
        ...(dto.tipo ? { tipo: dto.tipo } : {}),
        ...(dto.lugar?.trim() ? { lugar: dto.lugar.trim() } : {}),
      })
      .select('*').single();
    if (error) throw new ConflictException(error.message);
    await this.auditLogs.log({
      user_id: user.id, action: 'SESION_CREADA', entity: 'sessions', entityid: data.id,
      metadata: { group_id: dto.group_id, fecha: dto.session_date, tipo: dto.tipo ?? null },
    });
    return data;
  }

  private async sesionConPermiso(id: string, user: JwtUser) {
    const { data: sesion } = await this.supabase.admin.from('sessions').select('*').eq('id', id).maybeSingle();
    if (!sesion) throw new NotFoundException('Sesión no encontrada.');
    await this.assertAdminOrGroupEvaluador(sesion.group_id, user);
    return sesion as Record<string, any>;
  }

  async updateSession(id: string, dto: UpdateSessionDto, user: JwtUser) {
    const actual = await this.sesionConPermiso(id, user);
    this.assertHoras(dto.start_time !== undefined ? dto.start_time : actual.start_time, dto.end_time !== undefined ? dto.end_time : actual.end_time);
    const { data, error } = await this.supabase.admin.from('sessions').update(dto).eq('id', id).select('*').single();
    if (error || !data) throw new ConflictException(error?.message ?? 'No se pudo actualizar la sesión.');
    await this.auditLogs.log({
      user_id: user.id, action: dto.cancelada ? 'SESION_CANCELADA' : 'SESION_EDITADA', entity: 'sessions', entityid: id,
      metadata: { campos: Object.keys(dto) },
    });
    return data;
  }

  /** Una sesión con asistencia registrada no se borra (se cancela). */
  async deleteSession(id: string, user: JwtUser) {
    await this.sesionConPermiso(id, user);
    const { count } = await this.supabase.admin
      .from('session_attendance').select('id', { count: 'exact', head: true }).eq('session_id', id);
    if (count) throw new ConflictException('Esta sesión ya tiene asistencia registrada: cancélala en lugar de borrarla.');
    const { error } = await this.supabase.admin.from('sessions').delete().eq('id', id);
    if (error) throw new NotFoundException(error.message);
    await this.auditLogs.log({ user_id: user.id, action: 'SESION_ELIMINADA', entity: 'sessions', entityid: id });
    return { message: 'Sesión eliminada.' };
  }

  /**
   * Quienes pasan lista. En certificación: expedientes del grupo no
   * cancelados ni suspendidos (el evaluador, solo los suyos). En
   * capacitación: inscripciones del grupo que no se dieron de baja.
   * `id` es el del expediente o el de la inscripción, según `columna`.
   */
  async integrantes(groupId: string, user: JwtUser) {
    const { data: grupo } = await this.supabase.admin.from('groups').select('id, courses ( * )').eq('id', groupId).maybeSingle<Record<string, any>>();
    if (grupo?.courses?.tipo === 'capacitacion') {
      const { data, error } = await this.supabase.admin.from('enrollments')
        .select('id, status, participants ( full_name, email )').eq('group_id', groupId).neq('status', 'dropped');
      if (error) throw new ConflictException(error.message);
      return {
        columna: 'enrollment_id' as const,
        lista: (data ?? []).map((e: any) => ({ integrante_id: e.id as string, folio: '', nombre: (e.participants?.full_name ?? 'Participante') as string, email: e.participants?.email ?? null }))
          .sort((x, y) => x.nombre.localeCompare(y.nombre, 'es')),
      };
    }
    let q = this.supabase.admin.from('certification_processes')
      .select('*, participants ( full_name, email )').eq('group_id', groupId).neq('status', 'CANCELADO');
    if (!ADMIN_ROLES.includes(user.role)) q = q.eq('evaluator_id', user.id);
    const { data, error } = await q.order('created_at');
    if (error) throw new ConflictException(error.message);
    return {
      columna: 'process_id' as const,
      lista: (data ?? [])
        .filter((p: any) => p.inscripcion_estado !== 'suspendida')
        .map((p: any) => ({ integrante_id: p.id as string, folio: p.folio as string, nombre: (p.participants?.full_name ?? p.folio) as string, email: p.participants?.email ?? null })),
    };
  }

  private async asistenciaDe(sessionIds: string[], columna: 'process_id' | 'enrollment_id', ids: string[]) {
    const filas: Record<string, any>[] = [];
    for (let i = 0; i < sessionIds.length; i += 150) {
      const { data, error } = await this.supabase.admin.from('session_attendance')
        .select('session_id, process_id, enrollment_id, estado, hora, nota, capturado_at').in('session_id', sessionIds.slice(i, i + 150));
      if (error) throw new ConflictException(error.message);
      filas.push(...(data ?? []));
    }
    const validos = new Set(ids);
    return filas.filter((f) => validos.has(f[columna])).map((f): Record<string, any> => ({ ...f, integrante_id: f[columna] as string }));
  }

  /**
   * Porcentaje de asistencia de cada integrante sobre las sesiones ya
   * pasadas y no canceladas (tarde cuenta como asistencia; justificado no
   * cuenta en contra). También lo usa la constancia de capacitación presencial.
   */
  async resumenAsistencia(groupId: string, user: JwtUser) {
    const [sesiones, { columna, lista }] = await Promise.all([this.listSessions(groupId, user), this.integrantes(groupId, user)]);
    const asistencia = await this.asistenciaDe(sesiones.map((s: any) => s.id), columna, lista.map((i) => i.integrante_id));
    const hoy = fechaEnZona();
    const contables = sesiones.filter((s: any) => !s.cancelada && String(s.session_date).slice(0, 10) <= hoy);
    const resumen = lista.map((i) => {
      const mias = asistencia.filter((a) => a.integrante_id === i.integrante_id && contables.some((s: any) => s.id === a.session_id));
      const asistio = mias.filter((a) => a.estado === 'presente' || a.estado === 'tarde').length;
      const justificadas = mias.filter((a) => a.estado === 'justificado').length;
      const total = contables.length - justificadas;
      return { ...i, asistio, justificadas, total, pct: total > 0 ? Math.round((asistio / total) * 100) : null };
    });
    return { sesiones, asistencia, lista, resumen };
  }

  /** Pestaña Sesiones: las sesiones del grupo con su conteo y el porcentaje de cada integrante. */
  async sesionesDeGrupo(groupId: string, user: JwtUser) {
    await this.assertAdminOrGroupEvaluador(groupId, user);
    const { sesiones, asistencia, lista, resumen } = await this.resumenAsistencia(groupId, user);
    return {
      sesiones: sesiones.map((s: any) => {
        const de = asistencia.filter((a) => a.session_id === s.id);
        const n = (e: string) => de.filter((a) => a.estado === e).length;
        return { ...s, conteo: { presente: n('presente'), tarde: n('tarde'), justificado: n('justificado'), ausente: n('ausente'), sin_registro: lista.length - de.length } };
      }),
      resumen,
    };
  }

  /** Lista para pasar asistencia en una sesión, con lo ya registrado. */
  async listaDeSesion(sessionId: string, user: JwtUser) {
    const sesion = await this.sesionConPermiso(sessionId, user);
    const { columna, lista } = await this.integrantes(sesion.group_id, user);
    const registros = await this.asistenciaDe([sessionId], columna, lista.map((i) => i.integrante_id));
    return {
      sesion,
      integrantes: lista.map((i) => ({ ...i, registro: registros.find((r) => r.integrante_id === i.integrante_id) ?? null })),
    };
  }

  /**
   * Guarda el pase de lista. Idempotente (se puede reenviar tras capturarse
   * sin conexión): si ya hay un registro capturado después, se conserva ese.
   */
  async registrarAsistenciaSesion(sessionId: string, dto: AsistenciaSesionDto, user: JwtUser) {
    const sesion = await this.sesionConPermiso(sessionId, user);
    if (sesion.cancelada) throw new ConflictException('La sesión está cancelada.');
    const { columna, lista } = await this.integrantes(sesion.group_id, user);
    const validos = new Set(lista.map((i) => i.integrante_id));
    const previos = await this.asistenciaDe([sessionId], columna, [...validos]);
    const ahora = Date.now();

    const resultados: { integrante_id: string; ok: boolean; error?: string }[] = [];
    const filas: Record<string, unknown>[] = [];
    for (const r of dto.registros) {
      if (!validos.has(r.integrante_id)) { resultados.push({ integrante_id: r.integrante_id, ok: false, error: 'No es integrante activo de este grupo.' }); continue; }
      const t = r.capturado_at ? Date.parse(r.capturado_at) : NaN;
      const capturado = !isNaN(t) && t <= ahora + 60_000 ? new Date(t).toISOString() : new Date(ahora).toISOString();
      const previo = previos.find((p) => p.integrante_id === r.integrante_id);
      if (previo && previo.capturado_at > capturado) {
        resultados.push({ integrante_id: r.integrante_id, ok: false, error: 'Ya había un registro más reciente.' });
        continue;
      }
      filas.push({
        session_id: sessionId, [columna]: r.integrante_id, estado: r.estado, hora: r.hora || null, nota: r.nota?.trim() || null,
        capturado_at: capturado, registrado_at: new Date(ahora).toISOString(), registrado_por: user.id,
      });
      resultados.push({ integrante_id: r.integrante_id, ok: true });
    }
    if (filas.length) {
      const { error } = await this.supabase.admin.from('session_attendance').upsert(filas, { onConflict: `session_id,${columna}` });
      if (error) throw new ConflictException('No se pudo guardar la asistencia: ' + error.message);
      await this.auditLogs.log({
        user_id: user.id, action: 'ASISTENCIA_SESION', entity: 'sessions', entityid: sessionId,
        metadata: { registros: filas.length, sin_conexion: dto.registros.some((r) => !!r.capturado_at) },
      });
    }
    return resultados;
  }
}
