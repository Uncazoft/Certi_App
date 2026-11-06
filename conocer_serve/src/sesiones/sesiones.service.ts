import { ConflictException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';

/** Código que el frontend usa para cerrar la sesión local (ver sesion.interceptor.ts). */
export const SESION_INVALIDA = 'SESION_INVALIDA';
/** Cuánto se recuerda el estado de un usuario antes de volver a consultarlo. */
const CACHE_MS = 30_000;

interface EstadoUsuario { activo: boolean; rol: string; validosDesde: number | null }

/** 401 que significa "tu sesión ya no sirve" (no "contraseña incorrecta"). */
export function sesionInvalida(mensaje: string) {
  return new UnauthorizedException({ statusCode: 401, message: mensaje, codigo: SESION_INVALIDA });
}

/**
 * Validez de las sesiones (tokens JWT).
 *
 * Los JWT no se pueden "borrar": un token emitido sirve hasta que expira
 * (JWT_EXPIRES_IN). Para poder cortarlos antes, cada petición confirma que el
 * usuario sigue activo, que su rol es el del token y que el token se emitió
 * después de `users.tokens_validos_desde`. Revocar = mover esa fecha a ahora.
 *
 * El estado se cachea CACHE_MS para no consultar la base en cada petición; en
 * esta instancia una revocación aplica al instante (se invalida la caché) y en
 * otras instancias, a más tardar en CACHE_MS.
 *
 * Si la columna aún no existe (falta supabase_sesiones_revocables.sql), se
 * siguen validando activo y rol, y revocar responde con un aviso claro.
 */
@Injectable()
export class SesionesService {
  private readonly logger = new Logger(SesionesService.name);
  private readonly cache = new Map<string, { estado: EstadoUsuario | null; expira: number }>();
  /** null = aún no se sabe; false = falta la migración. */
  private columnaDisponible: boolean | null = null;

  constructor(private readonly supabase: SupabaseService) {}

  /** Lanza 401 SESION_INVALIDA si el token ya no debe aceptarse. */
  async verificar(userId: string, rolDelToken: string, emitidoEnSeg: number | undefined): Promise<void> {
    const estado = await this.estado(userId);
    if (!estado || !estado.activo) throw sesionInvalida('Tu cuenta está desactivada. Contacta a la administración.');
    if (estado.rol !== rolDelToken) throw sesionInvalida('Tu rol cambió. Inicia sesión de nuevo para continuar.');
    // iat va en segundos: un token del mismo segundo que la revocación también se corta (preferible a dejarlo pasar).
    if (estado.validosDesde && (emitidoEnSeg ?? 0) * 1000 < estado.validosDesde) {
      throw sesionInvalida('Tu sesión se cerró por seguridad. Inicia sesión de nuevo.');
    }
  }

  /** Olvida lo cacheado de un usuario (tras desactivarlo, cambiarle el rol, etc.). */
  invalidar(userId: string) { this.cache.delete(userId); }

  /** Cierra todas las sesiones de un usuario. */
  async revocar(userId: string): Promise<void> {
    await this.exigirColumna();
    const { error } = await this.supabase.admin.from('users')
      .update({ tokens_validos_desde: new Date().toISOString(), refresh_token_hash: null })
      .eq('id', userId);
    if (error) throw new ConflictException('No se pudieron cerrar las sesiones: ' + error.message);
    this.invalidar(userId);
  }

  /** Cierra las sesiones de todos los usuarios menos los indicados. Devuelve cuántos. */
  async revocarTodas(...excepto: string[]): Promise<number> {
    await this.exigirColumna();
    let q: any = this.supabase.admin.from('users')
      .update({ tokens_validos_desde: new Date().toISOString(), refresh_token_hash: null });
    for (const id of new Set(excepto)) q = q.neq('id', id);
    const { data, error } = await q.select('id');
    if (error) throw new ConflictException('No se pudieron cerrar las sesiones: ' + error.message);
    this.cache.clear();
    return (data ?? []).length;
  }

  /** Revocar si se puede; si falta la migración, al menos olvida la caché (desactivar y rol ya se validan). */
  async revocarSiDisponible(userId: string): Promise<boolean> {
    try {
      await this.revocar(userId);
      return true;
    } catch (err) {
      this.invalidar(userId);
      this.logger.warn(`No se revocaron las sesiones de ${userId}: ${err instanceof Error ? err.message : err}`);
      return false;
    }
  }

  // ════════════════════════════════════════════════════════════════════════

  private async estado(userId: string): Promise<EstadoUsuario | null> {
    const ahora = Date.now();
    const guardado = this.cache.get(userId);
    if (guardado && guardado.expira > ahora) return guardado.estado;

    const estado = await this.leer(userId);
    this.cache.set(userId, { estado, expira: ahora + CACHE_MS });
    if (this.cache.size > 5000) this.podar(ahora);
    return estado;
  }

  private async leer(userId: string): Promise<EstadoUsuario | null> {
    if (this.columnaDisponible !== false) {
      const { data, error } = await this.supabase.admin.from('users')
        .select('is_active, role, tokens_validos_desde').eq('id', userId).maybeSingle();
      if (!error) {
        this.columnaDisponible = true;
        return data ? { activo: !!data.is_active, rol: data.role, validosDesde: data.tokens_validos_desde ? new Date(data.tokens_validos_desde).getTime() : null } : null;
      }
      if (!esColumnaFaltante(error)) throw sesionInvalida('No se pudo verificar tu sesión. Intenta de nuevo.');
      this.columnaDisponible = false;
      this.logger.warn('Falta la columna users.tokens_validos_desde: ejecuta supabase_sesiones_revocables.sql para poder revocar sesiones.');
    }
    const { data, error } = await this.supabase.admin.from('users').select('is_active, role').eq('id', userId).maybeSingle();
    if (error) throw sesionInvalida('No se pudo verificar tu sesión. Intenta de nuevo.');
    return data ? { activo: !!data.is_active, rol: data.role, validosDesde: null } : null;
  }

  private async exigirColumna() {
    if (this.columnaDisponible === null) {
      const { error } = await this.supabase.admin.from('users').select('tokens_validos_desde').limit(1);
      this.columnaDisponible = !error || !esColumnaFaltante(error);
    }
    if (!this.columnaDisponible) {
      throw new ConflictException('Para cerrar sesiones hay que ejecutar antes la migración supabase_sesiones_revocables.sql.');
    }
  }

  private podar(ahora: number) {
    for (const [k, v] of this.cache) if (v.expira <= ahora) this.cache.delete(k);
  }
}

/** Error de PostgREST/Postgres por una columna que no existe. */
function esColumnaFaltante(error: { code?: string; message?: string }): boolean {
  return error.code === '42703' || error.code === 'PGRST204' || /tokens_validos_desde/.test(error.message ?? '');
}
