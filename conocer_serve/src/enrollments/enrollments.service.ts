import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { ParticipantsService } from '../participants/participants.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { CreateEnrollmentDto } from './dto/create-enrollment.dto';
import { requireAdmin } from '../common/roles';

type JwtUser = { id: string; role: string; email: string };

@Injectable()
export class EnrollmentsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly participants: ParticipantsService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  private requireAtLeastEvaluator(user: JwtUser) {
    if (!['SUPER_ADMIN', 'ADMIN', 'EVALUADOR'].includes(user.role)) {
      throw new ForbiddenException('No tienes permisos para esta acción.');
    }
  }

  /**
   * id de participante del propio candidato, sin crearlo (null si aún no
   * tiene expediente). Igual que ParticipantsService.listParticipants, acepta
   * un prerregistro del admin ligado solo por email.
   */
  private async ownParticipantId(user: JwtUser): Promise<string | null> {
    const { data: byUser } = await this.supabase.admin
      .from('participants').select('id').eq('user_id', user.id).limit(1).maybeSingle<{ id: string }>();
    if (byUser) return byUser.id;
    const { data: byEmail } = await this.supabase.admin
      .from('participants').select('id').eq('email', user.email).limit(1).maybeSingle<{ id: string }>();
    return byEmail?.id ?? null;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  LIST — Por group_id o por participant_id
  //  Un CANDIDATO solo ve sus propias inscripciones (se ignoran los filtros
  //  que mande); evaluadores y admins pueden filtrar libremente.
  // ════════════════════════════════════════════════════════════════════════════

  async listEnrollments(user: JwtUser, groupId?: string, participantId?: string) {
    if (user.role === 'CANDIDATO') {
      const ownId = await this.ownParticipantId(user);
      if (!ownId) return [];
      participantId = ownId;
      groupId = undefined;
    } else {
      this.requireAtLeastEvaluator(user);
    }

    let q = this.supabase.admin
      .from('enrollments')
      .select(`
        *,
        participants ( id, full_name, email, national_id ),
        groups ( id, name, course_id, courses ( id, name, code ) )
      `)
      .order('created_at', { ascending: false });

    if (groupId)       q = q.eq('group_id', groupId);
    if (participantId) q = q.eq('participant_id', participantId);

    const { data, error } = await q;
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  async getEnrollment(id: string, user: JwtUser) {
    if (user.role !== 'CANDIDATO') this.requireAtLeastEvaluator(user);

    const { data, error } = await this.supabase.admin
      .from('enrollments')
      .select(`
        *,
        participants ( id, full_name, email, national_id, phone ),
        groups ( id, name, courses ( id, name, code ) )
      `)
      .eq('id', id)
      .single();
    if (error || !data) throw new NotFoundException('Inscripción no encontrada.');

    if (user.role === 'CANDIDATO') {
      const ownId = await this.ownParticipantId(user);
      if (!ownId || data.participant_id !== ownId) {
        throw new ForbiddenException('No tienes acceso a esta inscripción.');
      }
    }
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  SELF-ENROLL — El propio candidato (CANDIDATO) solicita inscripción a un grupo
  //  Crea (o vincula) su registro de participante automáticamente si no existe.
  // ════════════════════════════════════════════════════════════════════════════

  async selfEnroll(groupId: string, user: JwtUser) {
    if (user.role !== 'CANDIDATO') {
      throw new ForbiddenException('Esta acción es solo para candidatos.');
    }

    // 1. El grupo debe existir y seguir abierto a inscripciones
    const { data: group, error: groupErr } = await this.supabase.admin
      .from('groups')
      .select('id, status')
      .eq('id', groupId)
      .single<{ id: string; status: string }>();
    if (groupErr || !group) throw new NotFoundException('Grupo no encontrado.');
    if (group.status !== 'abierto') {
      throw new ConflictException('Este grupo ya no acepta inscripciones.');
    }

    // 2. Buscar (o crear) su registro de candidato en participants
    const participant = await this.participants.resolveOrCreateSelfParticipant(user);

    // 3. Evitar inscripciones duplicadas
    const { data: existingEnrollment } = await this.supabase.admin
      .from('enrollments')
      .select('*')
      .eq('group_id', groupId)
      .eq('participant_id', participant.id)
      .maybeSingle();
    if (existingEnrollment) return existingEnrollment;

    // 4. Crear la inscripción
    const { data, error } = await this.supabase.admin
      .from('enrollments')
      .insert({ group_id: groupId, participant_id: participant.id, status: 'enrolled' })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  CREATE — Inscribir un participante a un grupo
  // ════════════════════════════════════════════════════════════════════════════

  async createEnrollment(dto: CreateEnrollmentDto, user: JwtUser) {
    requireAdmin(user);

    // Verificar que no esté ya inscrito en ese grupo
    const { data: existing } = await this.supabase.admin
      .from('enrollments')
      .select('id')
      .eq('group_id', dto.group_id)
      .eq('participant_id', dto.participant_id)
      .maybeSingle();

    if (existing) {
      throw new ConflictException('El participante ya está inscrito en este grupo.');
    }

    const { data, error } = await this.supabase.admin
      .from('enrollments')
      .insert({
        group_id:              dto.group_id,
        participant_id:        dto.participant_id,
        final_grade:           dto.final_grade ?? null,
        attendance_percentage: dto.attendance_percentage ?? null,
        status:                dto.status ?? 'enrolled',
      })
      .select('*')
      .single();

    if (error) throw new ConflictException(error.message);
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  UPDATE — Calificación, asistencia, estado, documentos
  // ════════════════════════════════════════════════════════════════════════════

  async updateEnrollment(id: string, dto: Partial<CreateEnrollmentDto>, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('enrollments')
      .update({ ...dto, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw new NotFoundException('Inscripción no encontrada.');
    return data;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  DELETE — Dar de baja la inscripción
  // ════════════════════════════════════════════════════════════════════════════

  async deleteEnrollment(id: string, user: JwtUser) {
    requireAdmin(user);
    const { error, count } = await this.supabase.admin
      .from('enrollments')
      .delete({ count: 'exact' })
      .eq('id', id);
    if (error) throw new NotFoundException(error.message);
    if (!count) throw new NotFoundException('No se encontró la inscripción.');
    await this.auditLogs.log({
      user_id: user.id,
      action: 'ENROLLMENT_DELETED', entity: 'enrollments', entityid: id,
    });
    return { message: 'Inscripción eliminada.' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  STATS — Resumen de un grupo (para reportes)
  // ════════════════════════════════════════════════════════════════════════════

  async getGroupStats(groupId: string, user: JwtUser) {
    this.requireAtLeastEvaluator(user);
    if (user.role === 'EVALUADOR') {
      const { data: g } = await this.supabase.admin.from('groups').select('evaluator_id').eq('id', groupId).maybeSingle();
      if (g?.evaluator_id !== user.id) throw new ForbiddenException('Solo puedes ver las estadísticas de tus grupos.');
    }
    const { data, error } = await this.supabase.admin
      .from('enrollments')
      .select('status, final_grade, attendance_percentage')
      .eq('group_id', groupId);

    if (error) throw new NotFoundException(error.message);
    const rows = data ?? [];

    return {
      total:       rows.length,
      enrolled:    rows.filter(r => r.status === 'enrolled').length,
      completed:   rows.filter(r => r.status === 'completed').length,
      dropped:     rows.filter(r => r.status === 'dropped').length,
      avg_grade:   rows.length ? +(rows.reduce((s, r) => s + (r.final_grade ?? 0), 0) / rows.length).toFixed(1) : null,
      avg_attend:  rows.length ? +(rows.reduce((s, r) => s + (r.attendance_percentage ?? 0), 0) / rows.length).toFixed(1) : null,
    };
  }
}
