import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ParticipantsService } from '../participants/participants.service';
import { ADMIN_ROLES, requireAdmin } from '../common/roles';
import { fechaEnZona } from '../calendario/calendario.service';
import {
  CrearCursoDto, EditarCursoDto, GrupoCapacitacionDto, InscribirDto, ItemDto, SeccionDto,
} from './dto/capacitacion.dto';

type JwtUser = { id: string; role: string; email?: string };
type Fila = Record<string, any>;

/** Estado de un elemento del curso para quien lo toma. */
export type EstadoItem = 'hecho' | 'disponible' | 'bloqueado';

/**
 * Disponibilidad de cada elemento (Moodle: availability), en el orden del
 * curso: oculto si no es visible; bloqueado por fecha o porque requiere
 * terminar el elemento anterior; si no, disponible o hecho.
 */
export function disponibilidad(items: Fila[], hechos: ReadonlySet<string>, hoy: string): { id: string; estado: EstadoItem; motivo: string | null }[] {
  const visibles = items.filter((i) => i.visible !== false);
  return visibles.map((it, k) => {
    if (hechos.has(it.id)) return { id: it.id, estado: 'hecho', motivo: null };
    if (it.disponible_desde && String(it.disponible_desde).slice(0, 10) > hoy) {
      const [a, m, d] = String(it.disponible_desde).slice(0, 10).split('-').map(Number);
      const fecha = new Date(a, m - 1, d).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
      return { id: it.id, estado: 'bloqueado', motivo: `Disponible desde el ${fecha}.` };
    }
    const anterior = visibles[k - 1];
    if (it.requiere_anterior && anterior && !hechos.has(anterior.id)) {
      return { id: it.id, estado: 'bloqueado', motivo: `Se abre cuando termines «${anterior.titulo}».` };
    }
    return { id: it.id, estado: 'disponible', motivo: null };
  });
}

/**
 * Cursos de capacitación (Fase 8). Cada curso es presencial o en línea:
 *  · presencial: grupos con sesiones y pase de lista (tabla session_attendance
 *    por enrollment_id); se termina con la asistencia mínima del curso.
 *  · en línea: secciones y elementos; se termina al completar los requeridos.
 * Al terminar se emite una constancia de participación con folio y QR.
 */
@Injectable()
export class CapacitacionService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly audit: AuditLogsService,
    private readonly notifications: NotificationsService,
    private readonly participants: ParticipantsService,
    private readonly config: ConfigService,
  ) {}

  // ════════════════════════════════════════════════════════════════════════
  //  CURSOS
  // ════════════════════════════════════════════════════════════════════════

  private async curso(id: string): Promise<Fila> {
    const { data } = await this.supabase.admin.from('courses').select('*').eq('id', id).maybeSingle();
    if (!data || data.tipo !== 'capacitacion') throw new NotFoundException('Curso de capacitación no encontrado.');
    return data;
  }

  /** La administración, o el instructor (evaluador) de algún grupo del curso. */
  private async assertPuedeVerCurso(courseId: string, user: JwtUser) {
    if (ADMIN_ROLES.includes(user.role)) return;
    if (user.role === 'EVALUADOR') {
      const { count } = await this.supabase.admin.from('groups').select('id', { count: 'exact', head: true })
        .eq('course_id', courseId).eq('evaluator_id', user.id);
      if (count) return;
    }
    throw new ForbiddenException('No tienes acceso a este curso.');
  }

  async listarCursos(user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin.from('courses')
      .select('*, estandares ( codigo, nombre ), groups ( id, archivado_at )').eq('tipo', 'capacitacion').order('created_at', { ascending: false });
    if (error) throw new ConflictException(error.message);
    return (data ?? []).map((c: Fila) => ({ ...c, grupos: (c.groups ?? []).filter((g: Fila) => !g.archivado_at).length, groups: undefined }));
  }

  async crearCurso(dto: CrearCursoDto, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin.from('courses').insert({
      name: dto.name.trim(), code: dto.code.trim().toUpperCase(), description: dto.description?.trim() || null,
      estandar_id: dto.estandar_id, duration_hours: dto.duration_hours ?? 1, modality: dto.modalidad, is_active: true,
      tipo: 'capacitacion', modalidad_curso: dto.modalidad, asistencia_minima: dto.asistencia_minima ?? 80, publicado: false,
    }).select('*').single();
    if (error) {
      throw new ConflictException(error.code === '23505' ? 'Ya existe un curso con esa clave. Usa otra.' : error.message);
    }
    await this.audit.log({ user_id: user.id, action: 'CAPACITACION_CREADA', entity: 'courses', entityid: data.id, metadata: { modalidad: dto.modalidad } });
    return data;
  }

  async editarCurso(id: string, dto: EditarCursoDto, user: JwtUser) {
    requireAdmin(user);
    await this.curso(id);
    const { data, error } = await this.supabase.admin.from('courses')
      .update({ ...dto, ...(dto.name ? { name: dto.name.trim() } : {}), updated_at: new Date().toISOString() })
      .eq('id', id).select('*').single();
    if (error || !data) throw new ConflictException(error?.message ?? 'No se pudo guardar el curso.');
    await this.audit.log({ user_id: user.id, action: 'CAPACITACION_EDITADA', entity: 'courses', entityid: id, metadata: { campos: Object.keys(dto) } });
    return data;
  }

  /** Curso con su contenido (en línea) y sus grupos. */
  async detalleCurso(id: string, user: JwtUser) {
    const curso = await this.curso(id);
    await this.assertPuedeVerCurso(id, user);
    const [contenido, { data: grupos }] = await Promise.all([
      this.contenido(id),
      this.supabase.admin.from('groups').select('*, users ( id, full_name ), enrollments ( id, status )').eq('course_id', id).order('created_at'),
    ]);
    return {
      curso,
      secciones: contenido,
      grupos: (grupos ?? [])
        .filter((g: Fila) => ADMIN_ROLES.includes(user.role) || g.evaluator_id === user.id)
        .map((g: Fila) => ({ ...g, inscritos: (g.enrollments ?? []).filter((e: Fila) => e.status !== 'dropped').length, enrollments: undefined })),
    };
  }

  private async contenido(courseId: string) {
    const { data: secciones, error } = await this.supabase.admin.from('course_sections')
      .select('*, course_items ( * )').eq('course_id', courseId).order('orden');
    if (error) throw new ConflictException(error.message);
    return (secciones ?? []).map((s: Fila): Fila => ({
      ...s, course_items: undefined,
      items: [...(s.course_items ?? [])].sort((a: Fila, b: Fila) => a.orden - b.orden),
    }));
  }

  /** Elementos del curso en orden (sección y luego elemento), sin secciones ocultas. */
  private async itemsEnOrden(courseId: string): Promise<Fila[]> {
    return (await this.contenido(courseId)).filter((s) => s.visible !== false).flatMap((s) => s.items);
  }

  // ════════════════════════════════════════════════════════════════════════
  //  CONTENIDO EN LÍNEA (solo cursos en línea)
  // ════════════════════════════════════════════════════════════════════════

  private async cursoEnLinea(courseId: string, user: JwtUser) {
    requireAdmin(user);
    const c = await this.curso(courseId);
    if (c.modalidad_curso !== 'en_linea') throw new ConflictException('Este curso es presencial: no lleva contenido en línea.');
    return c;
  }

  async crearSeccion(courseId: string, dto: SeccionDto, user: JwtUser) {
    await this.cursoEnLinea(courseId, user);
    if (!dto.titulo?.trim()) throw new BadRequestException('Ponle título a la sección.');
    const { data: ultima } = await this.supabase.admin.from('course_sections').select('orden').eq('course_id', courseId)
      .order('orden', { ascending: false }).limit(1).maybeSingle();
    const { data, error } = await this.supabase.admin.from('course_sections').insert({
      course_id: courseId, titulo: dto.titulo.trim(), resumen: dto.resumen?.trim() || null, orden: (ultima?.orden ?? -1) + 1,
    }).select('*').single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  private async seccion(id: string): Promise<Fila> {
    const { data } = await this.supabase.admin.from('course_sections').select('*').eq('id', id).maybeSingle();
    if (!data) throw new NotFoundException('Sección no encontrada.');
    return data;
  }

  async editarSeccion(id: string, dto: SeccionDto, user: JwtUser) {
    const s = await this.seccion(id);
    await this.cursoEnLinea(s.course_id, user);
    const { data, error } = await this.supabase.admin.from('course_sections').update(dto).eq('id', id).select('*').single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  async borrarSeccion(id: string, user: JwtUser) {
    const s = await this.seccion(id);
    await this.cursoEnLinea(s.course_id, user);
    const { error } = await this.supabase.admin.from('course_sections').delete().eq('id', id);
    if (error) throw new ConflictException(error.message);
    await this.audit.log({ user_id: user.id, action: 'CAPACITACION_SECCION_BORRADA', entity: 'course_sections', entityid: id });
    return { message: 'Sección borrada.' };
  }

  private validarItem(dto: ItemDto, tipo: string) {
    if (tipo === 'texto' && dto.contenido && !dto.contenido.texto?.trim()) throw new BadRequestException('Escribe el texto del elemento.');
    if (tipo !== 'texto' && dto.contenido && !dto.contenido.url) throw new BadRequestException('Pon la dirección (https://…) del elemento.');
  }

  async crearItem(sectionId: string, dto: ItemDto, user: JwtUser) {
    const s = await this.seccion(sectionId);
    await this.cursoEnLinea(s.course_id, user);
    if (!dto.tipo || !dto.titulo?.trim() || !dto.contenido) throw new BadRequestException('Elige el tipo, el título y el contenido.');
    this.validarItem(dto, dto.tipo);
    const { data: ultimo } = await this.supabase.admin.from('course_items').select('orden').eq('section_id', sectionId)
      .order('orden', { ascending: false }).limit(1).maybeSingle();
    const { data, error } = await this.supabase.admin.from('course_items').insert({
      section_id: sectionId, tipo: dto.tipo, titulo: dto.titulo.trim(), contenido: dto.contenido,
      requerido: dto.requerido ?? true, visible: dto.visible ?? true,
      disponible_desde: dto.disponible_desde ?? null, requiere_anterior: dto.requiere_anterior ?? false,
      orden: (ultimo?.orden ?? -1) + 1,
    }).select('*').single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  private async item(id: string): Promise<Fila> {
    const { data } = await this.supabase.admin.from('course_items').select('*, course_sections ( course_id )').eq('id', id).maybeSingle();
    if (!data) throw new NotFoundException('Elemento no encontrado.');
    return data;
  }

  async editarItem(id: string, dto: ItemDto, user: JwtUser) {
    const it = await this.item(id);
    await this.cursoEnLinea(it.course_sections.course_id, user);
    this.validarItem(dto, dto.tipo ?? it.tipo);
    const { data, error } = await this.supabase.admin.from('course_items')
      .update({ ...dto, ...(dto.titulo ? { titulo: dto.titulo.trim() } : {}) }).eq('id', id).select('*').single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  async borrarItem(id: string, user: JwtUser) {
    const it = await this.item(id);
    await this.cursoEnLinea(it.course_sections.course_id, user);
    const { error } = await this.supabase.admin.from('course_items').delete().eq('id', id);
    if (error) throw new ConflictException(error.message);
    await this.audit.log({ user_id: user.id, action: 'CAPACITACION_ELEMENTO_BORRADO', entity: 'course_items', entityid: id });
    return { message: 'Elemento borrado.' };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  GRUPOS E INSCRIPCIONES
  // ════════════════════════════════════════════════════════════════════════

  /** El grupo toma la modalidad del curso: nunca mezcla presencial y en línea. */
  async crearGrupo(courseId: string, dto: GrupoCapacitacionDto, user: JwtUser) {
    requireAdmin(user);
    const c = await this.curso(courseId);
    if (dto.start_date && dto.end_date && dto.end_date < dto.start_date) throw new BadRequestException('La fecha de fin es anterior a la de inicio.');
    if (dto.evaluator_id) {
      const { data: inst } = await this.supabase.admin.from('users').select('id, role, is_active').eq('id', dto.evaluator_id).maybeSingle();
      if (!inst || inst.role !== 'EVALUADOR' || inst.is_active === false) throw new BadRequestException('El instructor debe ser un evaluador activo.');
    }
    const { data, error } = await this.supabase.admin.from('groups').insert({
      course_id: courseId, name: dto.name.trim(), evaluator_id: dto.evaluator_id ?? null,
      start_date: dto.start_date ?? null, end_date: dto.end_date ?? null, capacity: dto.capacity ?? null,
      sede: c.modalidad_curso === 'presencial' ? dto.sede?.trim() || null : null,
      horario: dto.horario?.trim() || null, modalidad: c.modalidad_curso, visibilidad: 'propia',
    }).select('*').single();
    if (error) throw new ConflictException(error.message);
    await this.audit.log({ user_id: user.id, action: 'GRUPO_CREADO', entity: 'groups', entityid: data.id, metadata: { course_id: courseId, capacitacion: true } });
    return data;
  }

  private async grupo(groupId: string): Promise<Fila> {
    const { data } = await this.supabase.admin.from('groups').select('*, courses ( * )').eq('id', groupId).maybeSingle();
    if (!data || data.courses?.tipo !== 'capacitacion') throw new NotFoundException('Grupo de capacitación no encontrado.');
    return data;
  }

  private assertAdminOInstructor(g: Fila, user: JwtUser) {
    if (ADMIN_ROLES.includes(user.role) || (user.role === 'EVALUADOR' && g.evaluator_id === user.id)) return;
    throw new ForbiddenException('Solo la administración o el instructor del grupo.');
  }

  /** Candidatos para inscribir, por nombre o correo. */
  async buscarCandidatos(q: string, user: JwtUser) {
    requireAdmin(user);
    const limpio = (q ?? '').replace(/[,()*%\\]/g, ' ').trim().slice(0, 60);
    if (limpio.length < 2) return [];
    const { data, error } = await this.supabase.admin.from('users').select('id, full_name, email')
      .eq('role', 'CANDIDATO').or(`full_name.ilike.%${limpio}%,email.ilike.%${limpio}%`).order('full_name').limit(20);
    if (error) throw new ConflictException(error.message);
    return data ?? [];
  }

  async inscribir(groupId: string, dto: InscribirDto, user: JwtUser) {
    requireAdmin(user);
    const g = await this.grupo(groupId);
    if (g.archivado_at) throw new ConflictException('El grupo está archivado.');
    const { data: grupos } = await this.supabase.admin.from('groups').select('id').eq('course_id', g.course_id);
    const idsGrupos = (grupos ?? []).map((x: Fila) => x.id);
    let activos = (await this.inscripciones([groupId])).filter((e) => e.status !== 'dropped').length;

    const resultados: { user_id: string; ok: boolean; error?: string }[] = [];
    for (const userId of [...new Set(dto.user_ids)]) {
      try {
        if (g.capacity && activos >= g.capacity) throw new ConflictException(`El grupo ya está completo (cupo ${g.capacity}).`);
        const { data: u } = await this.supabase.admin.from('users').select('id, role').eq('id', userId).maybeSingle();
        if (!u || u.role !== 'CANDIDATO') throw new BadRequestException('Solo se inscriben candidatos.');
        const participante = await this.participants.resolveOrCreateParticipantForUser(userId);
        const { data: ya } = await this.supabase.admin.from('enrollments').select('id, status, group_id')
          .eq('participant_id', participante.id).in('group_id', idsGrupos);
        if ((ya ?? []).some((e: Fila) => e.status !== 'dropped')) throw new ConflictException('Ya está inscrito en este curso.');
        const baja = (ya ?? []).find((e: Fila) => e.group_id === groupId);
        // Si se había dado de baja de este grupo, se reactiva su inscripción.
        const { error } = baja
          ? await this.supabase.admin.from('enrollments').update({ status: 'enrolled' }).eq('id', baja.id)
          : await this.supabase.admin.from('enrollments').insert({ group_id: groupId, participant_id: participante.id, status: 'enrolled' });
        if (error) throw new ConflictException(error.message);
        activos++;
        await this.notifications.notifyUser(userId, {
          type: 'CAPACITACION', title: `Te inscribieron a ${g.courses.name}`,
          message: `Ya estás en el grupo ${g.name} (${g.courses.modalidad_curso === 'en_linea' ? 'en línea' : 'presencial'}). Encuéntralo en Mis cursos.`,
          payload: { tab: 'mis-cursos' },
        });
        resultados.push({ user_id: userId, ok: true });
      } catch (e: any) {
        resultados.push({ user_id: userId, ok: false, error: e?.message ?? 'No se pudo inscribir.' });
      }
    }
    if (resultados.some((r) => r.ok)) {
      await this.audit.log({
        user_id: user.id, action: 'CAPACITACION_INSCRIPCION', entity: 'groups', entityid: groupId,
        metadata: { inscritos: resultados.filter((r) => r.ok).map((r) => r.user_id) },
      });
    }
    return resultados;
  }

  private async inscripciones(groupIds: string[]): Promise<Fila[]> {
    if (!groupIds.length) return [];
    const { data, error } = await this.supabase.admin.from('enrollments')
      .select('id, group_id, status, participant_id, participants ( full_name, email, user_id ), constancias ( folio, emitida_at, revocada_at )')
      .in('group_id', groupIds);
    if (error) throw new ConflictException(error.message);
    return (data ?? []).map((e: Fila) => ({ ...e, constancia: Array.isArray(e.constancias) ? e.constancias[0] ?? null : e.constancias ?? null }));
  }

  /**
   * Avance de cada inscripción: en línea, elementos requeridos hechos;
   * presencial, porcentaje de asistencia sobre las sesiones ya pasadas y no
   * canceladas (tarde cuenta; justificado no cuenta en contra).
   */
  private async avances(g: Fila, enrollmentIds: string[]): Promise<Map<string, { cumple: boolean; texto: string; pct: number | null }>> {
    const r = new Map<string, { cumple: boolean; texto: string; pct: number | null }>();
    if (!enrollmentIds.length) return r;
    if (g.courses.modalidad_curso === 'en_linea') {
      const requeridos = (await this.itemsEnOrden(g.course_id)).filter((i) => i.visible !== false && i.requerido);
      const { data: hechos } = await this.supabase.admin.from('course_item_progress').select('item_id, enrollment_id').in('enrollment_id', enrollmentIds);
      for (const id of enrollmentIds) {
        const mios = new Set((hechos ?? []).filter((h: Fila) => h.enrollment_id === id).map((h: Fila) => h.item_id));
        const n = requeridos.filter((i) => mios.has(i.id)).length;
        const pct = requeridos.length ? Math.round((n / requeridos.length) * 100) : null;
        r.set(id, { cumple: requeridos.length > 0 && n === requeridos.length, texto: `${n} de ${requeridos.length} elementos`, pct });
      }
      return r;
    }
    const hoy = fechaEnZona();
    const { data: sesiones } = await this.supabase.admin.from('sessions').select('*').eq('group_id', g.id);
    const contables = (sesiones ?? []).filter((s: Fila) => !s.cancelada && String(s.session_date).slice(0, 10) <= hoy).map((s: Fila) => s.id);
    const { data: asis } = contables.length
      ? await this.supabase.admin.from('session_attendance').select('session_id, enrollment_id, estado').in('session_id', contables).in('enrollment_id', enrollmentIds)
      : { data: [] as Fila[] };
    for (const id of enrollmentIds) {
      const mias = (asis ?? []).filter((a: Fila) => a.enrollment_id === id);
      const asistio = mias.filter((a: Fila) => a.estado === 'presente' || a.estado === 'tarde').length;
      const total = contables.length - mias.filter((a: Fila) => a.estado === 'justificado').length;
      const pct = total > 0 ? Math.round((asistio / total) * 100) : null;
      r.set(id, { cumple: pct !== null && pct >= (g.courses.asistencia_minima ?? 80), texto: `${asistio} de ${total} sesiones`, pct });
    }
    return r;
  }

  async participantesDeGrupo(groupId: string, user: JwtUser) {
    const g = await this.grupo(groupId);
    this.assertAdminOInstructor(g, user);
    const lista = await this.inscripciones([groupId]);
    const avance = await this.avances(g, lista.filter((e) => e.status !== 'dropped').map((e) => e.id));
    return lista
      .map((e) => ({
        enrollment_id: e.id, status: e.status, nombre: e.participants?.full_name ?? 'Participante', email: e.participants?.email ?? null,
        avance: avance.get(e.id) ?? null, constancia: e.constancia,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  async darDeBaja(enrollmentId: string, user: JwtUser) {
    requireAdmin(user);
    const { data: e } = await this.supabase.admin.from('enrollments').select('id, group_id, status').eq('id', enrollmentId).maybeSingle();
    if (!e) throw new NotFoundException('Inscripción no encontrada.');
    await this.grupo(e.group_id);
    const { error } = await this.supabase.admin.from('enrollments').update({ status: 'dropped' }).eq('id', enrollmentId);
    if (error) throw new ConflictException(error.message);
    await this.audit.log({ user_id: user.id, action: 'CAPACITACION_BAJA', entity: 'enrollments', entityid: enrollmentId });
    return { message: 'Baja registrada.' };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  CONSTANCIAS
  // ════════════════════════════════════════════════════════════════════════

  private async emitir(e: Fila, g: Fila, emisor: string | null) {
    if (e.constancia) return e.constancia;
    for (let intento = 0; intento < 5; intento++) {
      const folio = `CAP-${new Date().getFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const { data, error } = await this.supabase.admin.from('constancias').insert({
        enrollment_id: e.id, folio, verification_token: crypto.randomBytes(24).toString('hex'), emitida_por: emisor,
      }).select('folio, emitida_at, revocada_at').single();
      if (!error) {
        await this.supabase.admin.from('enrollments').update({ status: 'completed' }).eq('id', e.id);
        await this.audit.log({ user_id: emisor ?? e.participants?.user_id ?? null, action: 'CONSTANCIA_EMITIDA', entity: 'constancias', entityid: folio, metadata: { enrollment_id: e.id } });
        if (e.participants?.user_id) {
          await this.notifications.notifyUser(e.participants.user_id, {
            type: 'CAPACITACION', title: '¡Terminaste tu capacitación!',
            message: `Tu constancia de participación de ${g.courses.name} (folio ${folio}) ya está lista para descargar en Mis cursos.`,
            payload: { tab: 'mis-cursos' },
          });
        }
        return data;
      }
      if (error.code !== '23505') throw new ConflictException(error.message);
      // Ya existía (otra petición la emitió al mismo tiempo) o chocó el folio: se reintenta o se devuelve la existente.
      const { data: existente } = await this.supabase.admin.from('constancias').select('folio, emitida_at, revocada_at').eq('enrollment_id', e.id).maybeSingle();
      if (existente) return existente;
    }
    throw new ConflictException('No se pudo generar un folio único. Intenta de nuevo.');
  }

  /** Emite la constancia a quienes ya cumplen el criterio del curso. */
  async emitirConstancias(groupId: string, user: JwtUser) {
    requireAdmin(user);
    const g = await this.grupo(groupId);
    const lista = (await this.inscripciones([groupId])).filter((e) => e.status !== 'dropped');
    const avance = await this.avances(g, lista.map((e) => e.id));
    const resultados: { enrollment_id: string; nombre: string; ok: boolean; folio?: string; error?: string }[] = [];
    for (const e of lista) {
      const nombre = e.participants?.full_name ?? 'Participante';
      if (e.constancia) { resultados.push({ enrollment_id: e.id, nombre, ok: true, folio: e.constancia.folio }); continue; }
      const a = avance.get(e.id);
      if (!a?.cumple) {
        resultados.push({ enrollment_id: e.id, nombre, ok: false, error: g.courses.modalidad_curso === 'en_linea'
          ? `Aún no termina los elementos requeridos (${a?.texto ?? 'sin avance'}).`
          : `Asistencia ${a?.pct ?? 0}% (mínimo ${g.courses.asistencia_minima ?? 80}%).` });
        continue;
      }
      const c = await this.emitir(e, g, user.id);
      resultados.push({ enrollment_id: e.id, nombre, ok: true, folio: c.folio });
    }
    return resultados;
  }

  /** Datos para el PDF de la constancia (dueño, administración o instructor). */
  async datosConstancia(enrollmentId: string, user: JwtUser) {
    const { data: e } = await this.supabase.admin.from('enrollments')
      .select('id, group_id, participants ( full_name, user_id ), constancias ( folio, verification_token, emitida_at, revocada_at )')
      .eq('id', enrollmentId).maybeSingle<Fila>();
    if (!e) throw new NotFoundException('Inscripción no encontrada.');
    const g = await this.grupo(e.group_id);
    if (e.participants?.user_id !== user.id) this.assertAdminOInstructor(g, user);
    const c = Array.isArray(e.constancias) ? e.constancias[0] : e.constancias;
    if (!c) throw new ConflictException('Esta inscripción aún no tiene constancia.');
    if (c.revocada_at) throw new ConflictException('Esta constancia fue revocada.');
    const frontendUrl = this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:4200';
    return {
      nombre: e.participants?.full_name ?? '', curso: g.courses.name, horas: g.courses.duration_hours ?? null,
      modalidad: g.courses.modalidad_curso, grupo: g.name, inicio: g.start_date, fin: g.end_date,
      folio: c.folio, emitida_at: c.emitida_at, url: `${frontendUrl}/verificar/${c.verification_token}`,
    };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  CANDIDATO: MIS CURSOS
  // ════════════════════════════════════════════════════════════════════════

  private async misInscripciones(user: JwtUser): Promise<Fila[]> {
    const { data: parts } = await this.supabase.admin.from('participants').select('id').eq('user_id', user.id);
    const ids = (parts ?? []).map((p: Fila) => p.id);
    if (!ids.length) return [];
    const { data, error } = await this.supabase.admin.from('enrollments')
      .select('id, status, group_id, participants ( full_name, user_id ), constancias ( folio, emitida_at, revocada_at ), groups ( *, courses ( * ), users ( full_name ) )')
      .in('participant_id', ids).neq('status', 'dropped');
    if (error) throw new ConflictException(error.message);
    return (data ?? [])
      .filter((e: Fila) => e.groups?.courses?.tipo === 'capacitacion')
      .map((e: Fila) => ({ ...e, constancia: Array.isArray(e.constancias) ? e.constancias[0] ?? null : e.constancias ?? null }));
  }

  async misCursos(user: JwtUser) {
    if (user.role !== 'CANDIDATO') throw new ForbiddenException('Solo para candidatos.');
    const lista = await this.misInscripciones(user);
    return Promise.all(lista.map(async (e) => {
      const a = (await this.avances(e.groups, [e.id])).get(e.id) ?? null;
      return {
        enrollment_id: e.id, status: e.status, curso: e.groups.courses.name, descripcion: e.groups.courses.description,
        modalidad: e.groups.courses.modalidad_curso, horas: e.groups.courses.duration_hours, asistencia_minima: e.groups.courses.asistencia_minima,
        grupo: e.groups.name, sede: e.groups.sede, horario: e.groups.horario, inicio: e.groups.start_date, fin: e.groups.end_date,
        instructor: e.groups.users?.full_name ?? null, avance: a, constancia: e.constancia && !e.constancia.revocada_at ? e.constancia : null,
      };
    }));
  }

  /** El curso por dentro para el candidato: contenido con su estado, o sesiones con su asistencia. */
  async miCurso(enrollmentId: string, user: JwtUser) {
    const e = (await this.misInscripciones(user)).find((x) => x.id === enrollmentId);
    if (!e) throw new NotFoundException('No encontramos este curso entre los tuyos.');
    const g = e.groups;
    const base = (await this.misCursos(user)).find((x) => x.enrollment_id === enrollmentId)!;
    if (g.courses.modalidad_curso === 'en_linea') {
      if (!g.courses.publicado) return { ...base, secciones: [], aviso: 'El contenido de este curso aún no está publicado. Te avisaremos cuando esté listo.' };
      const secciones = (await this.contenido(g.course_id)).filter((s) => s.visible !== false);
      const { data: hechos } = await this.supabase.admin.from('course_item_progress').select('item_id').eq('enrollment_id', enrollmentId);
      const estado = new Map(disponibilidad(secciones.flatMap((s) => s.items), new Set((hechos ?? []).map((h: Fila) => h.item_id)), fechaEnZona()).map((x) => [x.id, x]));
      return {
        ...base,
        secciones: secciones.map((s) => ({
          id: s.id, titulo: s.titulo, resumen: s.resumen,
          items: s.items.filter((i: Fila) => estado.has(i.id)).map((i: Fila) => {
            const st = estado.get(i.id)!;
            // Lo bloqueado no entrega su contenido.
            return { id: i.id, tipo: i.tipo, titulo: i.titulo, requerido: i.requerido, estado: st.estado, motivo: st.motivo, contenido: st.estado === 'bloqueado' ? null : i.contenido };
          }),
        })),
      };
    }
    const { data: sesiones } = await this.supabase.admin.from('sessions').select('*').eq('group_id', g.id).order('session_date');
    const ids = (sesiones ?? []).map((s: Fila) => s.id);
    const { data: asis } = ids.length
      ? await this.supabase.admin.from('session_attendance').select('session_id, estado').eq('enrollment_id', enrollmentId).in('session_id', ids)
      : { data: [] as Fila[] };
    return {
      ...base,
      sesiones: (sesiones ?? []).filter((s: Fila) => !s.cancelada).map((s: Fila) => ({
        id: s.id, fecha: s.session_date, inicio: s.start_time, fin: s.end_time, lugar: s.lugar ?? g.sede, tema: s.topic,
        asistencia: (asis ?? []).find((a: Fila) => a.session_id === s.id)?.estado ?? null,
      })),
    };
  }

  /** El candidato marca (o desmarca) un elemento; al terminar los requeridos se emite su constancia. */
  async marcarItem(itemId: string, hecho: boolean, user: JwtUser) {
    if (user.role !== 'CANDIDATO') throw new ForbiddenException('Solo para candidatos.');
    const it = await this.item(itemId);
    const courseId = it.course_sections.course_id;
    const e = (await this.misInscripciones(user)).find((x) => x.groups.course_id === courseId);
    if (!e) throw new ForbiddenException('No estás inscrito en este curso.');
    if (e.constancia && !hecho) throw new ConflictException('Ya terminaste el curso: tu avance ya no cambia.');
    if (!e.groups.courses.publicado) throw new ConflictException('El contenido de este curso aún no está publicado.');

    const items = await this.itemsEnOrden(courseId);
    const { data: hechos } = await this.supabase.admin.from('course_item_progress').select('item_id').eq('enrollment_id', e.id);
    const actual = disponibilidad(items, new Set((hechos ?? []).map((h: Fila) => h.item_id)), fechaEnZona()).find((x) => x.id === itemId);
    if (!actual) throw new NotFoundException('Elemento no disponible.');
    if (hecho && actual.estado === 'bloqueado') throw new ConflictException(actual.motivo ?? 'Este elemento aún no está disponible.');

    const { error } = hecho
      ? await this.supabase.admin.from('course_item_progress').upsert({ item_id: itemId, enrollment_id: e.id, completado_at: new Date().toISOString() }, { onConflict: 'item_id,enrollment_id' })
      : await this.supabase.admin.from('course_item_progress').delete().eq('item_id', itemId).eq('enrollment_id', e.id);
    if (error) throw new ConflictException(error.message);

    const a = (await this.avances(e.groups, [e.id])).get(e.id);
    const constancia = a?.cumple ? await this.emitir(e, e.groups, null) : null;
    return { avance: a ?? null, constancia };
  }
}
