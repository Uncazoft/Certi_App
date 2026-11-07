import { Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';

type JwtUser = { id: string; role: string };

// Las notificaciones de fichas de registro son un flujo operativo del
// ADMIN — el SUPER_ADMIN a propósito no las ve (tiene su propia vista de
// Solicitudes si la necesita, pero no debe ser interrumpido por la campanita).
const NOTIFIABLE_ROLES = ['ADMIN'];
/** Avisos con la misma clave dentro de esta ventana se juntan en uno. */
const VENTANA_AGRUPAR_MIN = 30;

export interface NotifyAdminsInput {
  type: string;
  title: string;
  message: string;
  payload?: Record<string, unknown>;
}

/**
 * Servicio de notificaciones in-app, disponible globalmente (ver
 * NotificationsModule). Igual que AuditLogsService: nunca debe romper
 * la operación principal, cualquier error al insertar se captura y
 * solo se reporta por consola.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly supabase: SupabaseService) {}

  async notifyAdmins(input: NotifyAdminsInput): Promise<void> {
    try {
      const { error } = await this.supabase.admin.from('notifications').insert({
        target_role: 'ADMIN',
        type: input.type,
        title: input.title,
        message: input.message,
        payload: input.payload ?? {},
      });
      if (error) console.error('[NotificationsService] Error al crear notificación:', error.message);
    } catch (err) {
      console.error('[NotificationsService] Excepción al crear notificación:', err);
    }
  }

  /** Aviso a una persona: quien sigue en el proceso debe saber que ya puede continuar. */
  async notifyUser(userId: string, input: NotifyAdminsInput): Promise<void> {
    try {
      const { error } = await this.supabase.admin.from('notifications').insert({
        target_role: 'USER',
        target_user_id: userId,
        type: input.type,
        title: input.title,
        message: input.message,
        payload: input.payload ?? {},
      });
      if (error) console.error('[NotificationsService] Error al crear notificación:', error.message);
    } catch (err) {
      console.error('[NotificationsService] Excepción al crear notificación:', err);
    }
  }

  /**
   * Aviso agrupado: si la persona ya tiene un aviso sin leer con la misma
   * `clave` de los últimos VENTANA_AGRUPAR_MIN minutos, se actualiza ese aviso
   * (con el nuevo total) en lugar de crear otro. Así 6 evidencias seguidas son
   * un solo aviso: "subió 6 evidencias".
   */
  async notifyUserAgrupado(userId: string, clave: string, construir: (total: number) => NotifyAdminsInput): Promise<void> {
    try {
      const { data: previos } = await this.supabase.admin.from('notifications')
        .select('id, payload, created_at').eq('target_user_id', userId).eq('read', false)
        .order('created_at', { ascending: false }).limit(30);
      const desde = Date.now() - VENTANA_AGRUPAR_MIN * 60_000;
      const previo = (previos ?? []).find((n: any) => n.payload?.clave === clave && new Date(n.created_at).getTime() >= desde);
      if (previo) {
        const total = (Number(previo.payload?.agrupados) || 1) + 1;
        const nuevo = construir(total);
        const { error } = await this.supabase.admin.from('notifications').update({
          type: nuevo.type, title: nuevo.title, message: nuevo.message,
          payload: { ...(nuevo.payload ?? {}), clave, agrupados: total },
        }).eq('id', previo.id);
        if (error) console.error('[NotificationsService] Error al agrupar notificación:', error.message);
        return;
      }
      const nuevo = construir(1);
      await this.notifyUser(userId, { ...nuevo, payload: { ...(nuevo.payload ?? {}), clave, agrupados: 1 } });
    } catch (err) {
      console.error('[NotificationsService] Excepción al agrupar notificación:', err);
    }
  }

  /** ADMIN ve las de administración; cualquier otro rol, solo las dirigidas a su usuario. */
  private scoped<T extends { in: Function; eq: Function }>(q: T, user: JwtUser): T {
    return NOTIFIABLE_ROLES.includes(user.role) ? q.in('target_role', NOTIFIABLE_ROLES) : q.eq('target_user_id', user.id);
  }

  async list(user: JwtUser, unreadOnly = false, limit = 50) {
    let q = this.scoped(this.supabase.admin
      .from('notifications')
      .select('*'), user)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (unreadOnly) q = q.eq('read', false);
    const { data, error } = await q;
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  async unreadCount(user: JwtUser): Promise<{ count: number }> {
    const { count, error } = await this.scoped(this.supabase.admin
      .from('notifications')
      .select('id', { count: 'exact', head: true }), user)
      .eq('read', false);
    if (error) throw new NotFoundException(error.message);
    return { count: count ?? 0 };
  }

  async markRead(id: string, user: JwtUser) {
    const { data, error } = await this.scoped(this.supabase.admin
      .from('notifications')
      .update({ read: true, read_by: user.id, read_at: new Date().toISOString() })
      .eq('id', id), user)
      .select('*')
      .single();
    if (error || !data) throw new NotFoundException('Notificación no encontrada.');
    return data;
  }
}
