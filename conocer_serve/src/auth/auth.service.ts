import { firmarAvatar } from '../common/archivos/avatares';
import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import type { StringValue } from 'ms';
import { SupabaseService } from '../supabase/supabase.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { JwtPayload } from './strategies/jwt.strategy';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { ProteccionLogin } from './proteccion-login';
import { Limitador } from '../common/limitador';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import { ADMIN_ROLES } from '../common/roles';
import { sesionInvalida } from '../sesiones/sesiones.service';

/** Registro público: hasta 30 cuentas por IP cada 10 min (un grupo puede registrarse a la vez desde la misma red). */
const limiteRegistro = new Limitador(30, 10 * 60 * 1000, 'Se crearon muchas cuentas desde tu conexión. Espera unos minutos e intenta de nuevo.');

// Tipos que coinciden con public.users
export type UserRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'EVALUADOR'
  | 'CANDIDATO';

export interface DbUser {
  id: string;
  institution_name: string | null;
  email: string;
  password_hash: string;
  full_name: string;
  role: UserRole;
  phone: string | null;
  avatar_url: string | null;
  avatar_status: string | null;
  is_active: boolean;
  refresh_token_hash: string | null;
  created_at: string;
  updated_at: string;
  // Ficha de Registro general de la cuenta (no ligada a una inscripción
  // particular) — se llena una sola vez tras crear la cuenta.
  ficha_registro_data: Record<string, unknown> | null;
  ficha_registro_submitted_at: string | null;
  terms_accepted_at: string | null;
}

export type SafeUser = Omit<DbUser, 'password_hash' | 'refresh_token_hash'>;

@Injectable()
export class AuthService {
  private readonly SALT_ROUNDS = 12;

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogsService,
    private readonly proteccion: ProteccionLogin,
    private readonly configuracion: ConfiguracionService,
  ) {}

  // ─── Login ────────────────────────────────────────────────────────────────

  async login(dto: LoginDto, ip: string | null = null): Promise<{ accessToken: string; refreshToken: string; user: SafeUser }> {
    const email = dto.email.toLowerCase().trim();
    // 0. Fuerza bruta: una cuenta (o IP) con demasiados fallos espera antes de reintentar.
    try {
      this.proteccion.verificar(email, ip);
    } catch (err) {
      await this.audit.log({ action: 'LOGIN_RECHAZADO_POR_BLOQUEO', entity: 'auth', metadata: { email }, ip });
      throw err;
    }

    // 1. Buscar usuario en public.users
    const { data: user, error } = await this.supabaseService.admin
      .from('users')
      .select('*')
      .eq('email', email)
      .eq('is_active', true)
      .single<DbUser>();

    if (error || !user) {
      await this.registrarFallo(email, ip, 'usuario_inexistente_o_inactivo');
      throw new UnauthorizedException('Credenciales incorrectas.');
    }

    // 2. Verificar contraseña con bcrypt
    const passwordValid = await bcrypt.compare(dto.password, user.password_hash);
    if (!passwordValid) {
      await this.registrarFallo(email, ip, 'contrasena_incorrecta', user.id);
      throw new UnauthorizedException('Credenciales incorrectas.');
    }
    this.proteccion.limpiar(email);
    // En mantenimiento solo entra la administración (para poder desactivarlo).
    if (!ADMIN_ROLES.includes(user.role)) await this.configuracion.exigirSinMantenimiento();

    // 3. Generar tokens
    const { accessToken, refreshToken } = await this.generateTokens(user);

    // 4. Guardar hash del refresh token en la BD
    await this.saveRefreshToken(user.id, refreshToken);
    await this.audit.log({ user_id: user.id, action: 'LOGIN_EXITOSO', entity: 'auth', metadata: { role: user.role }, ip });

    return {
      accessToken,
      refreshToken,
      user: await this.presentUser(user),
    };
  }

  /** Fallo de inicio de sesión: se audita y cuenta para el bloqueo por fuerza bruta. */
  private async registrarFallo(email: string, ip: string | null, motivo: string, userId: string | null = null) {
    const bloqueada = this.proteccion.registrarFallo(email, ip);
    await this.audit.log({ user_id: userId, action: 'LOGIN_FALLIDO', entity: 'auth', metadata: { email, motivo }, ip });
    if (bloqueada) {
      await this.audit.log({ user_id: userId, action: 'CUENTA_BLOQUEADA_TEMPORALMENTE', entity: 'auth', metadata: { email }, ip });
    }
  }

  // ─── Registro ─────────────────────────────────────────────────────────────

  async register(dto: RegisterDto, ip: string | null = null): Promise<{ accessToken: string; refreshToken: string; user: SafeUser }> {
    await this.configuracion.exigirSinMantenimiento();
    await this.configuracion.exigirModulo('registroPublico', 'El registro de cuentas nuevas está cerrado por el momento.');
    if (ip) limiteRegistro.registrar(ip);
    // 1. Verificar que el email no exista
    const { data: existing } = await this.supabaseService.admin
      .from('users')
      .select('id')
      .eq('email', dto.email.toLowerCase().trim())
      .maybeSingle();

    if (existing) {
      throw new ConflictException('Ya existe una cuenta con ese email.');
    }

    // 2. Hashear contraseña
    const password_hash = await bcrypt.hash(dto.password, this.SALT_ROUNDS);

    // 3. Insertar en public.users
    const { data: newUser, error } = await this.supabaseService.admin
      .from('users')
      .insert({
        email: dto.email.toLowerCase().trim(),
        password_hash,
        full_name: dto.full_name,
        // Nunca se toma el rol del cliente: el registro público es solo para candidatos.
        role: 'CANDIDATO',
        phone: dto.phone || null,
        institution_name: dto.institution_name || null,
        is_active: true,
      })
      .select('*')
      .single<DbUser>();

    if (error || !newUser) {
      throw new InternalServerErrorException('Error al crear el usuario: ' + (error?.message ?? ''));
    }

    // 4. Generar tokens y guardar refresh
    const { accessToken, refreshToken } = await this.generateTokens(newUser);
    await this.saveRefreshToken(newUser.id, refreshToken);

    return {
      accessToken,
      refreshToken,
      user: await this.presentUser(newUser),
    };
  }

  // ─── Obtener perfil por id (para GET /auth/me) ────────────────────────────

  async getMe(userId: string): Promise<SafeUser> {
    const { data: user, error } = await this.supabaseService.admin
      .from('users')
      .select('*')
      .eq('id', userId)
      .single<DbUser>();

    if (error || !user) {
      throw new NotFoundException('Usuario no encontrado.');
    }

    return this.presentUser(user);
  }

  // ─── Ficha de Registro general (una sola vez por cuenta) ──────────────────

  async submitFichaRegistro(userId: string, formData: Record<string, unknown>): Promise<SafeUser> {
    const now = new Date().toISOString();
    const { data: user, error } = await this.supabaseService.admin
      .from('users')
      .update({
        ficha_registro_data: formData,
        ficha_registro_submitted_at: now,
        terms_accepted_at: now,
        updated_at: now,
      })
      .eq('id', userId)
      .select('*')
      .single<DbUser>();

    if (error || !user) {
      throw new InternalServerErrorException('No se pudo guardar la ficha de registro: ' + (error?.message ?? ''));
    }

    return this.presentUser(user);
  }

  // ─── Obtener propia ficha de registro (para preview PDF del propio usuario) ──────

  async getMyFichaRegistro(userId: string): Promise<{
    full_name: string;
    ficha_registro_data: Record<string, unknown> | null;
    ficha_registro_submitted_at: string | null;
  }> {
    const { data, error } = await this.supabaseService.admin
      .from('users')
      .select('full_name, ficha_registro_data, ficha_registro_submitted_at')
      .eq('id', userId)
      .single<{
        full_name: string;
        ficha_registro_data: Record<string, unknown> | null;
        ficha_registro_submitted_at: string | null;
      }>();

    if (error || !data) throw new NotFoundException('Usuario no encontrado.');
    return data;
  }

  // ─── Refresh token ────────────────────────────────────────────────────────

  /** Valida la firma/vigencia del refresh token y entrega tokens nuevos (rotación). */
  async refreshFromToken(refreshToken: string): Promise<{ accessToken: string; refreshToken: string; user: SafeUser }> {
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw sesionInvalida('Tu sesión expiró. Inicia sesión de nuevo.');
    }
    try {
      return await this.refreshTokens(payload.sub, refreshToken, payload.iat);
    } catch {
      throw sesionInvalida('Tu sesión se cerró. Inicia sesión de nuevo.');
    }
  }

  async refreshTokens(userId: string, refreshToken: string, emitidoEnSeg?: number): Promise<{ accessToken: string; refreshToken: string; user: SafeUser }> {
    const { data: user, error } = await this.supabaseService.admin
      .from('users')
      .select('*')
      .eq('id', userId)
      .single<DbUser>();

    if (error || !user || !user.refresh_token_hash || !user.is_active) {
      throw new UnauthorizedException('Acceso denegado.');
    }

    const tokenValid = await bcrypt.compare(refreshToken, user.refresh_token_hash);
    if (!tokenValid) {
      throw new UnauthorizedException('Refresh token inválido.');
    }
    // Un inicio de sesión que terminó justo después de "cerrar sesiones" guardó su
    // refresh tras la revocación: si se emitió antes de la fecha de corte, no vale.
    const corte = (user as { tokens_validos_desde?: string | null }).tokens_validos_desde;
    if (corte && (emitidoEnSeg ?? 0) * 1000 < new Date(corte).getTime()) {
      throw new UnauthorizedException('La sesión se cerró por seguridad.');
    }

    const tokens = await this.generateTokens(user);
    await this.saveRefreshToken(user.id, tokens.refreshToken);
    // Con el perfil, al abrir la app basta esta petición para restaurar la sesión.
    return { ...tokens, user: await this.presentUser(user) };
  }

  // ─── Logout ───────────────────────────────────────────────────────────────

  async logout(userId: string): Promise<{ message: string }> {
    // Limpiar el refresh token en la BD
    await this.supabaseService.admin
      .from('users')
      .update({ refresh_token_hash: null })
      .eq('id', userId);
    await this.audit.log({ user_id: userId, action: 'LOGOUT', entity: 'auth', entityid: userId });

    return { message: 'Sesión cerrada correctamente.' };
  }

  /** Cerrar sesión con el refresh de la cookie. Vencido también vale: solo se usa para saber de quién es. */
  async logoutDesdeRefresh(refreshToken: string): Promise<void> {
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'), ignoreExpiration: true,
      });
    } catch {
      return; // firma inválida: no es nuestro, solo se borra la cookie
    }
    const { data: user } = await this.supabaseService.admin.from('users').select('refresh_token_hash').eq('id', payload.sub).maybeSingle();
    // Solo si es el refresh vigente: una cookie vieja no cierra la sesión que se abrió después.
    if (user?.refresh_token_hash && await bcrypt.compare(refreshToken, user.refresh_token_hash)) await this.logout(payload.sub);
  }

  // ─── Cambio de contraseña propia ──────────────────────────────────────────

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    confirmPassword: string,
  ): Promise<{ message: string }> {
    // Validar que nueva contraseña y confirmación coincidan
    if (newPassword !== confirmPassword) {
      throw new UnauthorizedException('La nueva contraseña y su confirmación no coinciden.');
    }

    // Obtener hash actual del usuario
    const { data: user, error } = await this.supabaseService.admin
      .from('users')
      .select('password_hash')
      .eq('id', userId)
      .single<{ password_hash: string }>();

    if (error || !user) {
      throw new NotFoundException('Usuario no encontrado.');
    }

    // Verificar contraseña actual
    const currentValid = await bcrypt.compare(currentPassword, user.password_hash);
    if (!currentValid) {
      throw new UnauthorizedException('La contraseña actual es incorrecta.');
    }

    // Hashear nueva contraseña con el mismo mecanismo seguro (bcrypt, 12 rondas)
    const password_hash = await bcrypt.hash(newPassword, this.SALT_ROUNDS);

    // Actualizar en BD e invalidar refresh tokens (cierra otras sesiones)
    const { error: updateError } = await this.supabaseService.admin
      .from('users')
      .update({
        password_hash,
        refresh_token_hash: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);

    if (updateError) {
      throw new InternalServerErrorException('No se pudo actualizar la contraseña.');
    }
    await this.audit.log({ user_id: userId, action: 'PASSWORD_CHANGED', entity: 'users', entityid: userId });

    return { message: 'Contraseña actualizada correctamente.' };
  }

  // ─── Helpers privados ─────────────────────────────────────────────────────

  private async generateTokens(user: DbUser) {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: this.config.getOrThrow<string>('JWT_SECRET'),
        expiresIn: (this.config.get<string>('JWT_EXPIRES_IN') ?? '15m') as StringValue,
      }),
      this.jwtService.signAsync(payload, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: (this.config.get<string>('JWT_REFRESH_EXPIRES_IN') ?? '7d') as StringValue,
      }),
    ]);

    return { accessToken, refreshToken };
  }

  private async saveRefreshToken(userId: string, refreshToken: string) {
    const hash = await bcrypt.hash(refreshToken, this.SALT_ROUNDS);
    await this.supabaseService.admin
      .from('users')
      .update({ refresh_token_hash: hash })
      .eq('id', userId);
  }

  /** Usuario sin secretos y con su foto de perfil como URL firmada. */
  private presentUser(user: DbUser): Promise<SafeUser> {
    return firmarAvatar(this.supabaseService.admin.storage, this.sanitizeUser(user));
  }

  private sanitizeUser(user: DbUser): SafeUser {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password_hash, refresh_token_hash, ...safe } = user;
    return safe;
  }
}
