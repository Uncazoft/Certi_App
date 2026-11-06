import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { requireSuperAdmin } from '../common/roles';

type JwtUser = { id: string; role: string };

/** Acciones que exigen la aprobación de un segundo super admin. */
export type AccionCritica = 'USER_DELETE' | 'GLOBAL_REVOKE' | 'GRANT_SUPER_ADMIN';

export const NOMBRE_ACCION: Record<AccionCritica, string> = {
  USER_DELETE: 'Eliminar un usuario',
  GLOBAL_REVOKE: 'Cerrar todas las sesiones',
  GRANT_SUPER_ADMIN: 'Dar rol de super admin',
};

/** Lo que hace la acción cuando ya está aprobada. Devuelve el mensaje para la persona. */
export type Ejecutor = (payload: Record<string, any>, ctx: { solicitante: string; aprobador: string }) => Promise<string>;

/** Una solicitud vence si nadie la atiende en este tiempo. */
const VIGENCIA_MS = 24 * 60 * 60 * 1000;

/**
 * Doble control (separación de funciones) para acciones críticas.
 *
 * Si hay al menos dos super admins activos, la acción no se ejecuta al
 * pedirla: queda una solicitud que OTRO super admin aprueba (con su
 * contraseña) o rechaza. Quien la pidió no puede aprobarla. Al aprobarse, se
 * ejecuta una sola vez (el cambio de estado es condicional).
 *
 * Si solo hay un super admin activo, el doble control es imposible: la acción
 * se ejecuta directamente y la auditoría lo anota. Lo mismo si falta la tabla
 * (supabase_aprobaciones.sql), para no dejar al sistema sin poder actuar.
 *
 * Cada módulo registra el ejecutor de sus acciones al iniciar (evita
 * dependencias circulares entre módulos).
 */
@Injectable()
export class AprobacionesService {
  private readonly logger = new Logger(AprobacionesService.name);
  private readonly ejecutores = new Map<AccionCritica, Ejecutor>();

  constructor(
    private readonly supabase: SupabaseService,
    private readonly audit: AuditLogsService,
  ) {}

  registrar(accion: AccionCritica, ejecutor: Ejecutor) { this.ejecutores.set(accion, ejecutor); }

  /**
   * Punto de entrada de una acción crítica: la ejecuta ya si el doble control
   * no aplica, o deja la solicitud pendiente.
   */
  async solicitarOEjecutar(user: JwtUser, accion: AccionCritica, payload: Record<string, any>, motivo: string, resumen: string)
    : Promise<{ message: string; pendiente: boolean; solicitud?: string }> {
    requireSuperAdmin(user);
    const ejecutor = this.ejecutorDe(accion);
    const otros = await this.otrosSuperAdmins(user.id);

    if (otros > 0) {
      const { data, error } = await this.supabase.admin.from('approval_requests').insert({
        action: accion, payload, resumen, motivo: motivo.trim(), requested_by: user.id, status: 'pendiente',
        expires_at: new Date(Date.now() + VIGENCIA_MS).toISOString(),
      }).select('id').single();
      if (!error && data) {
        await this.audit.log({ user_id: user.id, action: 'APROBACION_SOLICITADA', entity: 'approval_requests', entityid: data.id, metadata: { accion, resumen, motivo } });
        return {
          pendiente: true, solicitud: data.id,
          message: `Solicitud enviada: otro super admin debe aprobar «${NOMBRE_ACCION[accion]}» en las próximas 24 horas.`,
        };
      }
      if (!esTablaFaltante(error)) throw new ConflictException('No se pudo registrar la solicitud: ' + (error?.message ?? 'sin detalle'));
      this.logger.warn('Falta la tabla approval_requests: la acción crítica se ejecuta sin doble control (ejecuta supabase_aprobaciones.sql).');
    }

    const message = await ejecutor(payload, { solicitante: user.id, aprobador: user.id });
    await this.audit.log({
      user_id: user.id, action: 'ACCION_CRITICA_DIRECTA', entity: 'approval_requests',
      metadata: { accion, resumen, motivo, razon: otros > 0 ? 'falta_migracion' : 'un_solo_super_admin' },
    });
    return { message, pendiente: false };
  }

  async listar(user: JwtUser) {
    requireSuperAdmin(user);
    await this.vencerPendientes();
    const { data, error } = await this.supabase.admin.from('approval_requests')
      .select('*, solicitante:requested_by ( full_name, email ), aprobador:decided_by ( full_name, email )')
      .order('created_at', { ascending: false }).limit(50);
    if (error) {
      if (esTablaFaltante(error)) return { disponible: false, solicitudes: [] };
      throw new ConflictException(error.message);
    }
    return { disponible: true, solicitudes: data ?? [] };
  }

  /** Otro super admin aprueba con su contraseña; se ejecuta una sola vez. */
  async aprobar(id: string, user: JwtUser, password: string) {
    requireSuperAdmin(user);
    const solicitud = await this.obtener(id);
    if (solicitud.requested_by === user.id) {
      throw new ForbiddenException('No puedes aprobar una solicitud tuya: debe hacerlo otro super admin.');
    }
    await this.verificarPassword(user.id, password);
    this.asegurarPendiente(solicitud);

    // Cambio condicional: si dos personas aprueban a la vez, solo una gana.
    const { data: tomada } = await this.supabase.admin.from('approval_requests')
      .update({ status: 'ejecutando', decided_by: user.id, decided_at: new Date().toISOString() })
      .eq('id', id).eq('status', 'pendiente').select('id');
    if (!tomada?.length) throw new ConflictException('Esta solicitud ya fue atendida.');

    const accion = solicitud.action as AccionCritica;
    try {
      const message = await this.ejecutorDe(accion)(solicitud.payload ?? {}, { solicitante: solicitud.requested_by, aprobador: user.id });
      await this.supabase.admin.from('approval_requests')
        .update({ status: 'ejecutada', executed_at: new Date().toISOString(), result: { message } }).eq('id', id);
      await this.audit.log({ user_id: user.id, action: 'APROBACION_EJECUTADA', entity: 'approval_requests', entityid: id, metadata: { accion, resumen: solicitud.resumen, solicitante: solicitud.requested_by } });
      return { message };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al ejecutar la acción.';
      await this.supabase.admin.from('approval_requests').update({ status: 'fallida', result: { error: message } }).eq('id', id);
      await this.audit.log({ user_id: user.id, action: 'APROBACION_FALLIDA', entity: 'approval_requests', entityid: id, metadata: { accion, error: message } });
      throw err;
    }
  }

  async rechazar(id: string, user: JwtUser, motivo: string) {
    requireSuperAdmin(user);
    const solicitud = await this.obtener(id);
    if (solicitud.requested_by === user.id) throw new ForbiddenException('Para retirar una solicitud tuya, cancélala.');
    this.asegurarPendiente(solicitud);
    await this.cerrar(id, 'rechazada', user.id, { motivo_rechazo: motivo.trim() });
    await this.audit.log({ user_id: user.id, action: 'APROBACION_RECHAZADA', entity: 'approval_requests', entityid: id, metadata: { accion: solicitud.action, motivo } });
    return { message: 'Solicitud rechazada.' };
  }

  async cancelar(id: string, user: JwtUser) {
    requireSuperAdmin(user);
    const solicitud = await this.obtener(id);
    if (solicitud.requested_by !== user.id) throw new ForbiddenException('Solo quien pidió la acción puede cancelarla.');
    this.asegurarPendiente(solicitud);
    await this.cerrar(id, 'cancelada', user.id, {});
    await this.audit.log({ user_id: user.id, action: 'APROBACION_CANCELADA', entity: 'approval_requests', entityid: id, metadata: { accion: solicitud.action } });
    return { message: 'Solicitud cancelada.' };
  }

  /** Cuántas solicitudes esperan a un super admin (para avisos). */
  async pendientesPara(userId: string): Promise<number> {
    const { data, error } = await this.supabase.admin.from('approval_requests').select('id, requested_by, expires_at').eq('status', 'pendiente');
    if (error) return 0;
    const ahora = Date.now();
    return (data ?? []).filter((s: any) => s.requested_by !== userId && new Date(s.expires_at).getTime() > ahora).length;
  }

  // ════════════════════════════════════════════════════════════════════════

  private ejecutorDe(accion: AccionCritica): Ejecutor {
    const e = this.ejecutores.get(accion);
    if (!e) throw new ConflictException(`La acción ${accion} no está disponible.`);
    return e;
  }

  private async otrosSuperAdmins(userId: string): Promise<number> {
    const { data } = await this.supabase.admin.from('users').select('id').eq('role', 'SUPER_ADMIN').eq('is_active', true);
    return (data ?? []).filter((u: any) => u.id !== userId).length;
  }

  private async obtener(id: string): Promise<Record<string, any>> {
    const { data, error } = await this.supabase.admin.from('approval_requests').select('*').eq('id', id).maybeSingle();
    if (error && esTablaFaltante(error)) throw new ConflictException('Falta ejecutar la migración supabase_aprobaciones.sql.');
    if (!data) throw new NotFoundException('Solicitud no encontrada.');
    return data;
  }

  private asegurarPendiente(s: Record<string, any>) {
    if (s.status !== 'pendiente') throw new ConflictException('Esta solicitud ya fue atendida.');
    if (new Date(s.expires_at).getTime() <= Date.now()) throw new ConflictException('Esta solicitud venció. Pide la acción de nuevo.');
  }

  private async cerrar(id: string, status: string, userId: string, extra: Record<string, unknown>) {
    const { data } = await this.supabase.admin.from('approval_requests')
      .update({ status, decided_by: userId, decided_at: new Date().toISOString(), result: extra })
      .eq('id', id).eq('status', 'pendiente').select('id');
    if (!data?.length) throw new ConflictException('Esta solicitud ya fue atendida.');
  }

  private async vencerPendientes() {
    const { data } = await this.supabase.admin.from('approval_requests').select('id, expires_at').eq('status', 'pendiente');
    const ahora = Date.now();
    for (const s of (data ?? []) as any[]) {
      if (new Date(s.expires_at).getTime() <= ahora) {
        await this.supabase.admin.from('approval_requests').update({ status: 'vencida' }).eq('id', s.id).eq('status', 'pendiente');
      }
    }
  }

  private async verificarPassword(userId: string, password: string) {
    const { data } = await this.supabase.admin.from('users').select('password_hash').eq('id', userId).maybeSingle();
    if (!data || !(await bcrypt.compare(password ?? '', data.password_hash))) {
      throw new UnauthorizedException('Contraseña incorrecta.');
    }
  }
}

function esTablaFaltante(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return error.code === '42P01' || error.code === 'PGRST205' || (/approval_requests/.test(msg) && /does not exist|could not find/i.test(msg));
}
