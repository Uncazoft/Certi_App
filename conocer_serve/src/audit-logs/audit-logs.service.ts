import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { toCsv } from '../reports/reports.rules';
import { leerTodo } from '../common/leer-todo';

/** Filtros de la bitácora; todos opcionales. */
export interface FiltrosAuditoria {
  limit?: number | string;
  offset?: number | string;
  /** Parte del nombre de la acción (p. ej. LOGIN). */
  accion?: string;
  entidad?: string;
  usuario?: string;
  ip?: string;
  /** Fechas YYYY-MM-DD, inclusivas. */
  desde?: string;
  hasta?: string;
}

/** Filas máximas por exportación. */
const MAX_EXPORTACION = 10000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Solo letras, números y guion bajo: lo que usan las acciones y entidades. */
const texto = (v?: string) => (v ?? '').trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 60);
const fecha = (v?: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? '') ? v! : null);
const limpiarFiltros = (f: FiltrosAuditoria) =>
  Object.fromEntries(Object.entries(f).filter(([k, v]) => v && !['limit', 'offset'].includes(k)));

type JwtUser = { id: string; role: string };

export interface AuditLogEntry {
  user_id?: string | null;
  action: string;
  entity?: string;
  entityid?: string;
  metadata?: Record<string, unknown>;
  old_data?: Record<string, unknown> | null;
  ip?: string | null;
}

/**
 * Servicio de auditoría, disponible globalmente (ver AuditLogsModule).
 * El registro nunca debe romper la operación principal: cualquier error
 * al escribir el log se captura y solo se reporta por consola.
 */
@Injectable()
export class AuditLogsService {
  constructor(private readonly supabase: SupabaseService) {}

  async log(entry: AuditLogEntry): Promise<void> {
    try {
      // NOTA: la tabla real en Supabase usa entity_type/entity_id/new_data/
      // ip_address (no entity/entityid/metadata/ip) — se mapea aquí para no
      // tener que tocar los ~15 call sites existentes que usan los nombres
      // "amigables" del AuditLogEntry.
      const { error } = await this.supabase.admin.from('audit_logs').insert({
        user_id: entry.user_id ?? null,
        action: entry.action,
        entity_type: entry.entity ?? null,
        entity_id: entry.entityid ?? null,
        old_data: entry.old_data ?? null,
        new_data: entry.metadata ?? null,
        ip_address: entry.ip ?? null,
      });
      if (error) console.error('[AuditLogsService] Error al registrar auditoría:', error.message);
    } catch (err) {
      console.error('[AuditLogsService] Excepción al registrar auditoría:', err);
    }
  }

  /**
   * Bitácora con filtros (solo super admin). Sigue devolviendo una lista; para
   * paginar se pide `limit` y se avanza con `offset`.
   */
  async list(user: JwtUser, filtros: FiltrosAuditoria = {}) {
    if (user.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Solo el Super Admin puede ver la bitácora de auditoría.');
    }
    const limit = Math.min(Math.max(Number(filtros.limit) || 100, 1), 500);
    const offset = Math.max(Number(filtros.offset) || 0, 0);
    const { data, error } = await this.consulta(filtros)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  /** Mismos filtros, en CSV (hasta MAX_EXPORTACION filas). La exportación queda auditada. */
  async exportCsv(user: JwtUser, filtros: FiltrosAuditoria = {}): Promise<string> {
    if (user.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Solo el Super Admin puede exportar la bitácora de auditoría.');
    }
    const { filas: data, error } = await leerTodo(() => this.consulta(filtros).order('created_at', { ascending: false }).order('id'), MAX_EXPORTACION);
    if (error) throw new NotFoundException(error);
    const filas = data.map((l: any) => [
      l.created_at, l.users?.full_name ?? '', l.users?.email ?? '', l.action, l.entity_type ?? '', l.entity_id ?? '',
      l.ip_address ?? '', l.new_data ? JSON.stringify(l.new_data) : '', l.old_data ? JSON.stringify(l.old_data) : '',
    ]);
    await this.log({ user_id: user.id, action: 'AUDIT_EXPORTED', entity: 'audit_logs', metadata: { filas: filas.length, filtros: limpiarFiltros(filtros) } });
    return toCsv([
      ['Fecha', 'Usuario', 'Correo', 'Acción', 'Entidad', 'ID de entidad', 'IP', 'Datos nuevos', 'Datos anteriores'],
      ...filas,
    ]);
  }

  /** Consulta base con los filtros aplicados (todos opcionales y saneados). */
  private consulta(f: FiltrosAuditoria) {
    let q: any = this.supabase.admin.from('audit_logs').select('*, users ( id, full_name, email )');
    const accion = texto(f.accion);
    if (accion) q = q.ilike('action', `%${accion}%`);
    const entidad = texto(f.entidad);
    if (entidad) q = q.eq('entity_type', entidad);
    if (f.usuario && UUID.test(f.usuario)) q = q.eq('user_id', f.usuario);
    const ip = (f.ip ?? '').trim().replace(/[^0-9a-fA-F:.]/g, '').slice(0, 45);
    if (ip) q = q.eq('ip_address', ip);
    const desde = fecha(f.desde);
    if (desde) q = q.gte('created_at', `${desde}T00:00:00`);
    const hasta = fecha(f.hasta);
    if (hasta) q = q.lte('created_at', `${hasta}T23:59:59.999`);
    return q;
  }
}
