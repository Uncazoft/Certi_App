import { metadatosArchivo } from '../common/archivos/archivo.interceptor';
import {
  Injectable,
  Optional,
  OnModuleInit,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SesionesService } from '../sesiones/sesiones.service';
import { AprobacionesService } from '../aprobaciones/aprobaciones.service';
import { ProteccionLogin } from '../auth/proteccion-login';
import { CertificationsService } from '../certifications/certifications.service';
import { SafeUser } from '../auth/auth.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { ADMIN_ROLES } from '../common/roles';
import { AVATAR_BUCKET, firmarAvatar, firmarAvatares, rutaAvatar } from '../common/archivos/avatares';

const AVATAR_ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
const AVATAR_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

type JwtUser = { id: string; role: string };


/** Acciones de acceso que hace la propia persona. */
const ACCIONES_ACCESO = ['LOGIN_EXITOSO', 'LOGIN_FALLIDO', 'LOGOUT', 'PASSWORD_CHANGED'];
/** Acciones de la administración sobre la cuenta. */
const ACCIONES_SOBRE_CUENTA = [
  'USER_ACTIVATED', 'USER_DEACTIVATED', 'USER_ROLE_CHANGED', 'PASSWORD_RESET_BY_ADMIN',
  'SESIONES_REVOCADAS', 'CUENTA_DESBLOQUEADA',
];
/** Eventos que se muestran en el historial de una cuenta. */
const LIMITE_ACCESOS = 50;
@Injectable()
export class UsersService implements OnModuleInit {
  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly notifications: NotificationsService,
    private readonly sesiones: SesionesService,
    private readonly aprobaciones: AprobacionesService,
    private readonly proteccion: ProteccionLogin,
    @Optional() private readonly certifications?: CertificationsService,
  ) {}

  /** Acciones críticas que pueden requerir la aprobación de otro super admin. */
  onModuleInit() {
    this.aprobaciones.registrar('USER_DELETE', (p, ctx) => this.ejecutarEliminacion(p.userId, ctx.aprobador, ctx.solicitante));
    this.aprobaciones.registrar('GRANT_SUPER_ADMIN', async (p, ctx) => {
      const u = await this.ejecutarRol(p.userId, 'SUPER_ADMIN', ctx.aprobador, ctx.solicitante);
      return `${u.full_name ?? 'El usuario'} ahora es super admin.`;
    });
  }

  // ─── Listar usuarios ──────────────────────────────────────────────────────

  async findAll(requester: JwtUser): Promise<SafeUser[]> {
    this.requireAdmin(requester);

    const { data, error } = await this.supabaseService.admin
      .from('users')
      .select('id, institution_name, email, full_name, role, phone, avatar_url, avatar_status, is_active, created_at, updated_at, ficha_registro_submitted_at')
      .order('created_at', { ascending: false })
      .returns<SafeUser[]>();

    if (error) throw new NotFoundException('Error al obtener usuarios: ' + error.message);

    // Un ADMIN (no SUPER_ADMIN) no tiene ninguna visibilidad de cuentas
    // SUPER_ADMIN: se filtran por completo de la lista, no solo se ocultan
    // acciones sobre ellas.
    const rows = data ?? [];
    if (requester.role !== 'SUPER_ADMIN') {
      return firmarAvatares(this.supabaseService.admin.storage, rows.filter((u) => u.role !== 'SUPER_ADMIN'));
    }
    return firmarAvatares(this.supabaseService.admin.storage, rows);
  }

  // ─── Obtener un usuario ───────────────────────────────────────────────────

  async findOne(id: string, requester: JwtUser): Promise<SafeUser> {
    this.requireAdmin(requester);

    const { data, error } = await this.supabaseService.admin
      .from('users')
      .select('id, institution_name, email, full_name, role, phone, avatar_url, avatar_status, is_active, created_at, updated_at')
      .eq('id', id)
      .single<SafeUser>();

    if (error || !data) throw new NotFoundException('Usuario no encontrado.');
    // Invisibilidad total de SUPER_ADMIN para cualquiera que no lo sea.
    this.assertCanActOnTarget(data.role, requester);
    return firmarAvatar(this.supabaseService.admin.storage, data);
  }

  // ─── Ficha de Registro general de un usuario (para descarga en PDF) ───────

  async getFichaRegistro(
    id: string,
    requester: JwtUser,
  ): Promise<{
    full_name: string;
    ficha_registro_data: Record<string, unknown> | null;
    ficha_registro_submitted_at: string | null;
  }> {
    this.requireAdmin(requester);

    const { data, error } = await this.supabaseService.admin
      .from('users')
      .select('full_name, role, ficha_registro_data, ficha_registro_submitted_at')
      .eq('id', id)
      .single<{
        full_name: string;
        role: string;
        ficha_registro_data: Record<string, unknown> | null;
        ficha_registro_submitted_at: string | null;
      }>();

    if (error || !data) throw new NotFoundException('Usuario no encontrado.');
    this.assertCanActOnTarget(data.role, requester);
    if (!data.ficha_registro_data) {
      throw new NotFoundException('Este usuario aún no ha llenado su Ficha de Registro.');
    }
    const { role: _role, ...rest } = data;
    return rest;
  }

  // ─── Actualizar usuario ───────────────────────────────────────────────────

  async update(
    id: string,
    body: UpdateUserDto,
    requester: JwtUser,
  ): Promise<SafeUser> {
    // Un usuario puede editar su propio perfil (solo datos básicos)
    // Un admin puede editar cualquier usuario
    const isSelf = requester.id === id;
    const isAdmin = this.isAdminRole(requester.role);

    if (!isSelf && !isAdmin) {
      throw new ForbiddenException('No tienes permisos para editar este usuario.');
    }

    // Activar/desactivar una cuenta es una acción administrativa.
    if (body.is_active !== undefined && !isAdmin) {
      throw new ForbiddenException('No tienes permisos para activar o desactivar cuentas.');
    }

    // Solo SUPER_ADMIN puede cambiar roles
    if (body.role && requester.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Solo el SUPER_ADMIN puede cambiar roles.');
    }

    // Un ADMIN no puede editar a otro ADMIN ni a un SUPER_ADMIN (y a este
    // último ni siquiera puede verlo). Esto no aplica a la edición del propio
    // perfil.
    if (!isSelf) {
      const targetRole = await this.getTargetRole(id);
      this.assertCanActOnTarget(targetRole, requester);
    }

    const { data, error } = await this.supabaseService.admin
      .from('users')
      .update({ ...body, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id, institution_name, email, full_name, role, phone, avatar_url, avatar_status, is_active, created_at, updated_at')
      .single<SafeUser>();

    if (error || !data) throw new NotFoundException('Usuario no encontrado o no se pudo actualizar.');
    if (body.role === 'EVALUADOR') await this.certifications?.acreditarCertificadosDe(id).catch(() => 0);
    return firmarAvatar(this.supabaseService.admin.storage, data);
  }

  // ─── Foto de perfil ──────────────────────────────────────────────────────
  // Un usuario puede subir/cambiar su propia foto; un admin puede cambiar la
  // de cualquiera. El archivo vive en el bucket público `avatars` de Storage
  // (una foto de perfil no requiere URL firmada); solo se guarda la URL
  // pública final en users.avatar_url.

  async uploadAvatar(
    id: string,
    file: Express.Multer.File | undefined,
    requester: JwtUser,
    faceCheckRaw?: string,
  ): Promise<SafeUser> {
    const isSelf = requester.id === id;
    const isAdmin = this.isAdminRole(requester.role);
    if (!isSelf && !isAdmin) {
      throw new ForbiddenException('No tienes permisos para cambiar la foto de este usuario.');
    }
    if (!file) {
      throw new ConflictException('Selecciona el archivo que vas a subir.');
    }
    if (!AVATAR_ALLOWED_MIME.includes(file.mimetype)) {
      throw new ConflictException('Formato no soportado. Usa una imagen JPG, PNG o WEBP.');
    }

    const ext = AVATAR_MIME_EXT[file.mimetype];
    const storagePath = `${id}/avatar.${ext}`;

    // Si el usuario ya tenía una foto con otra extensión, la eliminamos para
    // no dejar archivos huérfanos en el bucket.
    const otherExts = Object.values(AVATAR_MIME_EXT).filter((e) => e !== ext);
    if (otherExts.length) {
      await this.supabaseService.admin.storage
        .from(AVATAR_BUCKET)
        .remove(otherExts.map((e) => `${id}/avatar.${e}`));
    }

    const { error: uploadErr } = await this.supabaseService.admin.storage
      .from(AVATAR_BUCKET)
      .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: true });
    if (uploadErr) {
      throw new ConflictException(
        `No se pudo subir la foto: ${uploadErr.message}. Verifica que el bucket "${AVATAR_BUCKET}" exista en Supabase Storage.`,
      );
    }

    // El bucket es privado: se guarda la ruta y cada respuesta lleva una URL
    // firmada nueva (ver common/archivos/avatares.ts), que además evita que el
    // navegador muestre la foto anterior en caché.
    const avatarUrl = storagePath;

    const { data, error } = await this.supabaseService.admin
      .from('users')
      .update({ avatar_url: avatarUrl, avatar_status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id, institution_name, email, full_name, role, phone, avatar_url, avatar_status, is_active, created_at, updated_at')
      .single<SafeUser>();

    if (error || !data) throw new NotFoundException('Usuario no encontrado o no se pudo actualizar.');

    // Resumen (opcional) del chequeo automático hecho en el navegador con
    // MediaPipe — solo informativo, nunca decide nada por sí solo.
    let faceCheckSummary: { apta?: boolean; motivo?: string } | undefined;
    if (faceCheckRaw) {
      try {
        const parsed = JSON.parse(faceCheckRaw);
        faceCheckSummary = { apta: parsed?.resultado?.apta, motivo: parsed?.resultado?.motivo };
      } catch {
        faceCheckSummary = undefined;
      }
    }

    await this.auditLogs.log({
      user_id: requester.id,
      action: 'USER_AVATAR_UPDATED',
      entity: 'users',
      entityid: id,
      metadata: { ...faceCheckSummary, ...metadatosArchivo(file) },
    });

    // Aviso al admin: el chequeo automático solo filtra lo evidente (que no
    // sea un rostro, mal encuadrado, etc.) — la veracidad (que sea
    // realmente la persona) siempre la confirma un humano.
    await this.notifications.notifyAdmins({
      type: 'AVATAR_UPLOADED',
      title: 'Nueva foto de perfil para revisar',
      message: `${data.full_name} actualizó su foto de perfil.${
        faceCheckSummary?.apta === false ? ' (No pasó el chequeo automático — revisar con atención.)' : ''
      }`,
      payload: { user_id: id, full_name: data.full_name, face_check: faceCheckSummary ?? null },
    });

    return firmarAvatar(this.supabaseService.admin.storage, data);
  }

  // ─── Revisar foto de perfil (validar / rechazar) ──────────────────────────
  //
  // "Validar" solo confirma que un admin ya la revisó (queda en el
  // historial). "Rechazar" además QUITA la foto (limpia avatar_url y borra
  // el archivo del bucket) — el usuario vuelve a ver su inicial como avatar
  // y deberá subir una nueva; así no queda una foto rechazada visible en
  // ningún lado de la app sin tener que tocar cada sitio donde se muestra.

  async reviewAvatar(
    id: string,
    action: 'validated' | 'rejected',
    requester: JwtUser,
  ): Promise<SafeUser> {
    this.requireAdmin(requester);

    const { data: target } = await this.supabaseService.admin
      .from('users')
      .select('role, avatar_url')
      .eq('id', id)
      .single<{ role: string; avatar_url: string | null }>();
    if (!target) throw new NotFoundException('Usuario no encontrado.');
    this.assertCanActOnTarget(target.role, requester);

    const patch: Record<string, unknown> = { avatar_status: action, updated_at: new Date().toISOString() };
    if (action === 'rejected') {
      patch['avatar_url'] = null;
      if (target.avatar_url) {
        // Best-effort: si falla el borrado del archivo no bloqueamos el
        // rechazo (el usuario ya no lo ve de todos modos, vía avatar_url).
        const path = rutaAvatar(target.avatar_url);
        if (path) await this.supabaseService.admin.storage.from(AVATAR_BUCKET).remove([path]);
      }
    }

    const { data, error } = await this.supabaseService.admin
      .from('users')
      .update(patch)
      .eq('id', id)
      .select('id, institution_name, email, full_name, role, phone, avatar_url, avatar_status, is_active, created_at, updated_at')
      .single<SafeUser>();
    if (error || !data) throw new NotFoundException('Usuario no encontrado o no se pudo actualizar.');

    await this.auditLogs.log({
      user_id: requester.id,
      action: action === 'validated' ? 'USER_AVATAR_VALIDATED' : 'USER_AVATAR_REJECTED',
      entity: 'users',
      entityid: id,
    });

    return firmarAvatar(this.supabaseService.admin.storage, data);
  }

  // ─── Desactivar/activar usuario ───────────────────────────────────────────

  async toggleActive(id: string, requester: JwtUser): Promise<SafeUser> {
    this.requireSuperAdminOrAdmin(requester);

    const { data: current } = await this.supabaseService.admin
      .from('users')
      .select('is_active, role')
      .eq('id', id)
      .single<{ is_active: boolean; role: string }>();

    if (!current) throw new NotFoundException('Usuario no encontrado.');
    this.assertCanActOnTarget(current.role, requester);

    const { data, error } = await this.supabaseService.admin
      .from('users')
      .update({ is_active: !current.is_active, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id, institution_name, email, full_name, role, phone, avatar_url, avatar_status, is_active, created_at, updated_at')
      .single<SafeUser>();

    if (error || !data) throw new NotFoundException('Error al actualizar usuario.');
    // Desactivar corta sus sesiones al momento (la estrategia JWT ya rechaza cuentas inactivas).
    if (current.is_active) await this.sesiones.revocarSiDisponible(id);
    else this.sesiones.invalidar(id);
    await this.auditLogs.log({
      user_id: requester.id,
      action: current.is_active ? 'USER_DEACTIVATED' : 'USER_ACTIVATED',
      entity: 'users',
      entityid: id,
    });
    return firmarAvatar(this.supabaseService.admin.storage, data);
  }

  // ─── Cambiar rol ──────────────────────────────────────────────────────────

  async changeRole(
    id: string,
    role: string,
    requester: JwtUser,
    motivo?: string,
  ): Promise<SafeUser | { message: string; pendiente: boolean }> {
    if (requester.role !== 'SUPER_ADMIN' && requester.role !== 'ADMIN') {
      throw new ForbiddenException('No tienes permisos para cambiar roles.');
    }

    if (id === requester.id) {
      throw new ForbiddenException('No puedes cambiar tu propio rol.');
    }

    const validRoles = ['SUPER_ADMIN', 'ADMIN', 'EVALUADOR', 'CANDIDATO'];
    if (!validRoles.includes(role)) {
      throw new ForbiddenException('Rol inválido.');
    }

    // Solo SUPER_ADMIN puede asignar rol SUPER_ADMIN o ADMIN
    if ((role === 'SUPER_ADMIN' || role === 'ADMIN') && requester.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Solo un SUPER_ADMIN puede asignar ese rol.');
    }

    // Jerarquía sobre el usuario objetivo: un ADMIN no puede "bajar de nivel"
    // (ni tocar de ninguna forma el rol de) a otro ADMIN, y no tiene ninguna
    // visibilidad de cuentas SUPER_ADMIN.
    const targetRole = await this.getTargetRole(id);
    this.assertCanActOnTarget(targetRole, requester);

    // Dar el rol más alto es una acción crítica: con dos o más super admins, otro debe aprobarla.
    if (role === 'SUPER_ADMIN' && targetRole !== 'SUPER_ADMIN') {
      const { data: target } = await this.supabaseService.admin.from('users').select('full_name, email').eq('id', id).maybeSingle();
      return this.aprobaciones.solicitarOEjecutar(requester, 'GRANT_SUPER_ADMIN', { userId: id },
        motivo?.trim() || 'Sin motivo indicado', `Dar rol de super admin a ${target?.full_name ?? id} (${target?.email ?? ''})`);
    }
    return this.ejecutarRol(id, role, requester.id);
  }

  /** Aplica el cambio de rol (directo o ya aprobado). */
  private async ejecutarRol(id: string, role: string, actorId: string, solicitanteId?: string): Promise<any> {
    const { data, error } = await this.supabaseService.admin
      .from('users')
      .update({ role, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id, institution_name, email, full_name, role, phone, avatar_url, avatar_status, is_active, created_at, updated_at')
      .single<SafeUser>();

    if (error || !data) throw new NotFoundException('Usuario no encontrado.');
    // Un candidato que se vuelve evaluador ya puede evaluar los estándares en los que se certificó aquí.
    if (role === 'EVALUADOR') await this.certifications?.acreditarCertificadosDe(id).catch(() => 0);
    // Su token trae el rol anterior: al olvidar la caché, la siguiente petición lo rechaza.
    this.sesiones.invalidar(id);
    await this.auditLogs.log({
      user_id: actorId,
      action: 'USER_ROLE_CHANGED',
      entity: 'users',
      entityid: id,
      metadata: { new_role: role, ...(solicitanteId && solicitanteId !== actorId ? { solicitado_por: solicitanteId } : {}) },
    });
    return firmarAvatar(this.supabaseService.admin.storage, data);
  }

  // ─── Restablecer contraseña (solo SUPER_ADMIN) ─────────────────────────────
  //
  // Nota: las contraseñas se guardan como hash bcrypt (irreversible), así que
  // no es posible "recuperar" la contraseña original de nadie — lo que sí se
  // puede (y es la práctica estándar) es que un SUPER_ADMIN la RESTABLEZCA a
  // una nueva, forzando además el cierre de sesión del usuario afectado.

  private readonly SALT_ROUNDS = 12;

  async resetPassword(
    id: string,
    newPassword: string,
    requester: JwtUser,
  ): Promise<{ message: string }> {
    if (requester.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Solo un SUPER_ADMIN puede restablecer contraseñas.');
    }

    const password_hash = await bcrypt.hash(newPassword, this.SALT_ROUNDS);

    const { data, error } = await this.supabaseService.admin
      .from('users')
      .update({
        password_hash,
        refresh_token_hash: null, // fuerza a cerrar sesión en todos sus dispositivos
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('id')
      .single();

    if (error || !data) throw new NotFoundException('Usuario no encontrado.');
    const sesionesCerradas = await this.sesiones.revocarSiDisponible(id);

    await this.auditLogs.log({
      user_id: requester.id,
      action: 'PASSWORD_RESET_BY_ADMIN',
      entity: 'users',
      entityid: id,
      metadata: { sesiones_cerradas: sesionesCerradas },
    });

    return { message: 'Contraseña restablecida correctamente.' };
  }

  // ─── Historial de accesos de un usuario ─────────────────────────────────────
  //
  // Inicios y cierres de sesión, intentos fallidos con su correo, bloqueos y
  // cambios de cuenta (rol, estado, contraseña, sesiones cerradas). Misma
  // jerarquía que el resto de acciones sobre usuarios. Solo lectura.

  async accesos(id: string, requester: JwtUser) {
    this.requireSuperAdminOrAdmin(requester);
    const targetRole = await this.getTargetRole(id);
    this.assertCanActOnTarget(targetRole, requester);

    const { data: target } = await this.supabaseService.admin.from('users').select('id, email, full_name, is_active, tokens_validos_desde').eq('id', id).maybeSingle();
    if (!target) throw new NotFoundException('Usuario no encontrado.');
    const email = String(target.email ?? '').toLowerCase();

    const columnas = 'id, action, created_at, ip_address, new_data, user_id, entity_id, users ( full_name )';
    const [propias, sobreEl, fallidos] = await Promise.all([
      // Lo que hizo la persona: entrar, salir, cambiar su contraseña.
      this.supabaseService.admin.from('audit_logs').select(columnas).eq('user_id', id)
        .in('action', ACCIONES_ACCESO).order('created_at', { ascending: false }).limit(LIMITE_ACCESOS),
      // Lo que se hizo sobre su cuenta (por la administración).
      this.supabaseService.admin.from('audit_logs').select(columnas).eq('entity_id', id)
        .in('action', ACCIONES_SOBRE_CUENTA).order('created_at', { ascending: false }).limit(LIMITE_ACCESOS),
      // Intentos fallidos con su correo (también los que no traen user_id).
      this.supabaseService.admin.from('audit_logs').select(columnas).in('action', ['LOGIN_FALLIDO', 'CUENTA_BLOQUEADA_TEMPORALMENTE', 'LOGIN_RECHAZADO_POR_BLOQUEO'])
        .eq('new_data->>email', email).order('created_at', { ascending: false }).limit(LIMITE_ACCESOS),
    ]);
    const vistos = new Set<string>();
    const eventos = [...(propias.data ?? []), ...(sobreEl.data ?? []), ...(fallidos.data ?? [])]
      .filter((e: any) => !vistos.has(String(e.id)) && vistos.add(String(e.id)))
      .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, LIMITE_ACCESOS)
      .map((e: any) => ({
        id: e.id, accion: e.action, fecha: e.created_at, ip: e.ip_address ?? null,
        // Quién lo hizo, si no fue la propia persona (p. ej. la administración).
        por: e.user_id && e.user_id !== id ? e.users?.full_name ?? 'Administración' : null,
        detalle: e.new_data?.motivo ?? e.new_data?.new_role ?? null,
      }));

    const semana = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const enSemana = eventos.filter((e) => new Date(e.fecha).getTime() > semana);
    return {
      usuario: { id, email: target.email, full_name: target.full_name, is_active: !!target.is_active },
      ultimoAcceso: eventos.find((e) => e.accion === 'LOGIN_EXITOSO') ?? null,
      fallos7d: enSemana.filter((e) => e.accion === 'LOGIN_FALLIDO').length,
      ips7d: [...new Set(enSemana.filter((e) => e.accion === 'LOGIN_EXITOSO' && e.ip).map((e) => e.ip))],
      // Bloqueo por intentos fallidos en este servidor (se borra al reiniciarlo).
      bloqueo: this.proteccion.estado(email),
      sesionesCerradasDesde: target.tokens_validos_desde ?? null,
      eventos,
      errores: [propias.error, sobreEl.error, fallidos.error].filter(Boolean).map((e: any) => e.message),
    };
  }

  /** Quita el bloqueo por intentos fallidos (p. ej. la persona recordó su contraseña). */
  async desbloquear(id: string, requester: JwtUser): Promise<{ message: string }> {
    this.requireSuperAdminOrAdmin(requester);
    const targetRole = await this.getTargetRole(id);
    this.assertCanActOnTarget(targetRole, requester);
    const { data: target } = await this.supabaseService.admin.from('users').select('email, full_name').eq('id', id).maybeSingle();
    if (!target) throw new NotFoundException('Usuario no encontrado.');
    const antes = this.proteccion.estado(target.email);
    this.proteccion.limpiar(target.email);
    await this.auditLogs.log({
      user_id: requester.id, action: 'CUENTA_DESBLOQUEADA', entity: 'users', entityid: id,
      metadata: { email: target.email, estaba_bloqueada: antes.bloqueada, fallos: antes.fallosRecientes },
    });
    return { message: `Se quitó el bloqueo de ${target.full_name}. Ya puede intentar entrar de nuevo.` };
  }

  // ─── Cerrar sesiones de un usuario ──────────────────────────────────────────
  //
  // Corta todos sus tokens vigentes (en todos sus dispositivos); tendrá que
  // volver a iniciar sesión. Misma jerarquía que el resto de acciones sobre
  // usuarios. El motivo es obligatorio y queda en la auditoría.

  async revokeSessions(id: string, motivo: string, requester: JwtUser): Promise<{ message: string }> {
    this.requireSuperAdminOrAdmin(requester);
    if (id === requester.id) {
      throw new ForbiddenException('Para cerrar tu propia sesión usa "Cerrar sesión".');
    }
    const targetRole = await this.getTargetRole(id);
    this.assertCanActOnTarget(targetRole, requester);

    await this.sesiones.revocar(id);
    await this.auditLogs.log({
      user_id: requester.id,
      action: 'SESIONES_REVOCADAS',
      entity: 'users',
      entityid: id,
      metadata: { motivo: motivo.trim() },
    });
    return { message: 'Se cerraron todas las sesiones del usuario.' };
  }

  // ─── Eliminar usuario (solo SUPER_ADMIN, requiere su propia contraseña) ───
  //
  // Requiere confirmación explícita en el frontend + la contraseña actual del
  // SUPER_ADMIN que solicita la eliminación (se verifica contra su hash).
  // No se permite auto-eliminarse. Si el usuario tiene actividad asociada
  // (cursos, certificados, documentos, auditoría, etc.) la base de datos
  // rechaza el borrado por integridad referencial y se informa con claridad
  // en vez de dejarlo a medias — en ese caso conviene desactivarlo en su lugar.

  async deleteUser(
    id: string,
    password: string,
    requester: JwtUser,
    motivo?: string,
  ): Promise<{ message: string; pendiente?: boolean }> {
    if (requester.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Solo un SUPER_ADMIN puede eliminar usuarios.');
    }
    if (id === requester.id) {
      throw new ForbiddenException('No puedes eliminar tu propia cuenta.');
    }

    const { data: requesterRow } = await this.supabaseService.admin
      .from('users')
      .select('password_hash')
      .eq('id', requester.id)
      .single<{ password_hash: string }>();

    if (!requesterRow) throw new NotFoundException('No se pudo verificar tu cuenta.');

    const passwordValid = await bcrypt.compare(password, requesterRow.password_hash);
    if (!passwordValid) {
      throw new UnauthorizedException('Contraseña incorrecta.');
    }

    const { data: target } = await this.supabaseService.admin
      .from('users')
      .select('id, email, full_name, role')
      .eq('id', id)
      .single<{ id: string; email: string; full_name: string; role: string }>();

    if (!target) throw new NotFoundException('Usuario no encontrado.');

    // Acción crítica: con dos o más super admins, otro debe aprobarla.
    return this.aprobaciones.solicitarOEjecutar(requester, 'USER_DELETE', { userId: id },
      motivo?.trim() || 'Sin motivo indicado', `Eliminar a ${target.full_name} (${target.email}, ${target.role})`);
  }

  /** Elimina al usuario (directo o ya aprobado). */
  private async ejecutarEliminacion(id: string, actorId: string, solicitanteId: string): Promise<string> {
    const { data: target } = await this.supabaseService.admin
      .from('users').select('id, email, full_name, role').eq('id', id)
      .maybeSingle<{ id: string; email: string; full_name: string; role: string }>();
    if (!target) throw new NotFoundException('El usuario ya no existe.');

    const { error } = await this.supabaseService.admin
      .from('users')
      .delete()
      .eq('id', id);

    if (error) {
      if (error.code === '23503') {
        throw new ConflictException(
          `No se puede eliminar a "${target.full_name}" porque tiene actividad asociada en el sistema (cursos, certificados, documentos, auditoría u otros registros). Desactívalo en su lugar.`,
        );
      }
      throw new InternalServerErrorException('No se pudo eliminar el usuario: ' + error.message);
    }
    this.sesiones.invalidar(id);

    await this.auditLogs.log({
      user_id: actorId,
      action: 'USER_DELETED',
      entity: 'users',
      entityid: id,
      metadata: {
        deleted_email: target.email, deleted_full_name: target.full_name, deleted_role: target.role,
        ...(solicitanteId !== actorId ? { solicitado_por: solicitanteId } : {}),
      },
    });

    return `Usuario "${target.full_name}" eliminado correctamente.`;
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private isAdminRole(role: string): boolean {
    return ADMIN_ROLES.includes(role);
  }

  private requireAdmin(requester: JwtUser): void {
    if (!this.isAdminRole(requester.role)) {
      throw new ForbiddenException('No tienes permisos para esta acción.');
    }
  }

  private requireSuperAdminOrAdmin(requester: JwtUser): void {
    if (!ADMIN_ROLES.includes(requester.role)) {
      throw new ForbiddenException('No tienes permisos para esta acción.');
    }
  }

  // ─── Jerarquía de administración ────────────────────────────────────────
  //
  // SUPER_ADMIN: acceso y control totales, sin restricciones.
  // ADMIN: administra libremente candidatos y evaluadores, y PUEDE VER a
  //   otros ADMIN, pero no puede modificarlos, desactivarlos ni cambiar su
  //   rol — no puede "bajar de nivel" a ningún admin. Un ADMIN no tiene
  //   NINGUNA visibilidad de cuentas SUPER_ADMIN: para efectos prácticos no
  //   existen (se responde 404, no 403, para que ni siquiera pueda
  //   confirmar que existen).

  /** Solo el rol actual del usuario objetivo — para chequeos de jerarquía. */
  private async getTargetRole(id: string): Promise<string | null> {
    const { data } = await this.supabaseService.admin
      .from('users')
      .select('role')
      .eq('id', id)
      .single<{ role: string }>();
    return data?.role ?? null;
  }

  /**
   * Verifica que `requester` tenga permiso para ver/modificar a un usuario
   * cuyo rol actual es `targetRole`. Un SUPER_ADMIN siempre puede. Para
   * cualquier otro requester: si el objetivo es SUPER_ADMIN, se lanza
   * NotFoundException (invisibilidad total); si el objetivo es ADMIN, se
   * lanza ForbiddenException (visible pero intocable).
   */
  private assertCanActOnTarget(targetRole: string | null, requester: JwtUser): void {
    if (requester.role === 'SUPER_ADMIN') return;
    if (targetRole === 'SUPER_ADMIN') {
      throw new NotFoundException('Usuario no encontrado.');
    }
    if (targetRole === 'ADMIN') {
      throw new ForbiddenException('No tienes permisos para administrar a otro administrador.');
    }
  }
}
