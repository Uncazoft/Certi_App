import { Injectable, signal, computed, inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import { ApiService } from './api.service';
import { apiErrorMessage, esFallaDeRed } from '../utils/api-error';
import { vaciar } from '../utils/almacen-local';

// Roles que coinciden con public.users en Supabase
export type UserRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'EVALUADOR'
  | 'CANDIDATO';

// Tipo que coincide con la respuesta del backend (SafeUser)
export interface User {
  id: string;
  institution_name: string | null;
  email: string;
  full_name: string;
  role: UserRole;
  phone: string | null;
  avatar_url: string | null;
  avatar_status: 'pending' | 'validated' | 'rejected' | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  // Ficha de Registro general de la cuenta (no ligada a una certificación en
  // particular) — se llena una sola vez, justo después de crear la cuenta.
  ficha_registro_submitted_at?: string | null;
}

/** El refresh token ya no llega aquí: el backend lo pone en una cookie httpOnly. */
interface AuthResponse {
  accessToken: string;
  user: User;
}

/** Lo único que queda en localStorage: saber que hay sesión y de quién, sin credenciales. */
type PistaSesion = Pick<User, 'id' | 'role' | 'full_name' | 'ficha_registro_submitted_at'>;

/** Al abrir la app, cuánto se espera a restaurar la sesión antes de seguir con la pista guardada. */
const MS_RESTAURAR = 8_000;
const MS_SALIR = 8_000;
/** Cada cuánto se confirma que la sesión no fue cerrada por la administración. */
const MS_VIGIA = 60_000;

/** ¿El servidor dijo que la sesión ya no sirve (y no fue la red)? */
function sesionRechazada(e: unknown): boolean {
  const status = (e as { status?: number })?.status ?? 0;
  return !esFallaDeRed(e) && status > 0 && status < 500;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  /** Versiones anteriores guardaban aquí los tokens; solo se leen para migrar y se borran. */
  private readonly TOKEN_KEY = 'app_access_token';
  private readonly REFRESH_KEY = 'app_refresh_token';
  private readonly SESSION_KEY = 'app_session';
  /** Se cerró sesión sin red: la cookie sigue viva y hay que invalidarla al volver. */
  private readonly SALIDA_PENDIENTE_KEY = 'app_salida_pendiente';
  /** El access token (15 min) vive solo en memoria: no lo puede leer otro script desde el almacenamiento. */
  private accessToken: string | null = null;
  private readonly AVISO_SESION_KEY = 'app_aviso_sesion';
  private readonly isBrowser: boolean;

  private readonly api = inject(ApiService);
  private readonly router = inject(Router);

  currentUser = signal<User | null>(null);
  isLoading = signal(false);

  // ─── Computed: estados derivados del rol ──────────────────────────────────

  isAuthenticated = computed(() => this.currentUser() !== null);
  userRole = computed(() => this.currentUser()?.role ?? null);

  isSuperAdmin = computed(() => this.currentUser()?.role === 'SUPER_ADMIN');
  isAdmin      = computed(() => this.currentUser()?.role === 'ADMIN');
  isEvaluador  = computed(() => this.currentUser()?.role === 'EVALUADOR');
  isCandidato  = computed(() => this.currentUser()?.role === 'CANDIDATO');

  /** Puede gestionar usuarios (admin o superior) */
  canManageUsers = computed(() =>
    ['SUPER_ADMIN', 'ADMIN'].includes(this.currentUser()?.role ?? '')
  );

  /** Puede ver reportes y gestión de grupos */
  canManageGroups = computed(() =>
    ['SUPER_ADMIN', 'ADMIN'].includes(this.currentUser()?.role ?? '')
  );

  /** La ficha de registro general ya fue completada */
  fichaRegistroCompletada = computed(() => !!this.currentUser()?.ficha_registro_submitted_at);

  constructor() {
    this.isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
    if (this.isBrowser) {
      this.loadSession();
      // Si se abrió sin red, la sesión se restaura en cuanto vuelve.
      window.addEventListener('online', () => {
        if (this.isAuthenticated() && !this.accessToken) this.renovarSesion().catch(() => null);
      });
      // Si la administración cierra esta sesión, se nota en menos de un minuto
      // (o al volver a la pestaña), aunque el usuario no esté haciendo nada.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.comprobarSesion(); });
      setInterval(() => { if (document.visibilityState === 'visible') this.comprobarSesion(); }, MS_VIGIA);
    }
  }

  /**
   * Al abrir la app (provideAppInitializer): restaura el access token con la
   * cookie. Sin red o con el servidor lento se sigue con la pista guardada y se
   * reintenta al volver la conexión; si el servidor rechaza la sesión, se borra.
   */
  async iniciar(): Promise<void> {
    if (!this.isBrowser) return;
    if (this.leer(this.SALIDA_PENDIENTE_KEY)) {
      this.clearStorage();
      this.currentUser.set(null);
      await this.cerrarEnServidor();
      return;
    }
    const legado = this.leer(this.REFRESH_KEY);
    if (!this.currentUser() && !legado) return;
    const espera = new Promise<'espera'>(ok => setTimeout(() => ok('espera'), MS_RESTAURAR));
    const r = await Promise.race([this.renovarSesion().catch(() => 'red' as const), espera]);
    if (r === null) { this.clearStorage(); this.currentUser.set(null); }
  }

  // ─── Token ────────────────────────────────────────────────────────────────

  getToken(): string | null {
    return this.accessToken;
  }

  /** Pregunta al servidor si la sesión sigue vigente; si no, sesionInterceptor la cierra con el motivo. */
  private comprobarSesion() {
    if (!this.isAuthenticated() || !this.accessToken) return;
    this.api.get('/auth/sesion', this.accessToken).subscribe({ error: () => undefined });
  }

  /** Renovación en curso: varias peticiones que fallan a la vez esperan la misma. */
  private renovando: Promise<string | null> | null = null;

  /**
   * El access token dura poco (JWT_EXPIRES_IN, 15 min): con la cookie httpOnly
   * se pide uno nuevo sin volver a iniciar sesión. Devuelve el token nuevo, null
   * si el servidor ya no acepta la sesión (vencida, revocada, cuenta inactiva) o
   * falla (rechaza) si no hubo red: eso no cierra la sesión.
   */
  renovarSesion(): Promise<string | null> {
    if (!this.isBrowser) return Promise.resolve(null);
    if (this.renovando) return this.renovando;
    const pedir = async (): Promise<string | null> => {
      // Una sola vez: la sesión de la versión anterior pasa a la cookie.
      const legado = this.leer(this.REFRESH_KEY);
      try {
        const r = await firstValueFrom(this.api.post<AuthResponse>('/auth/refresh', legado ? { refreshToken: legado } : {}));
        this.accessToken = r.accessToken;
        this.borrarLegado();
        if (r.user) this.saveSession(r.user);
        return r.accessToken;
      } catch (e) {
        if (!sesionRechazada(e)) throw e;
        this.borrarLegado();
        return null;
      }
    };
    // Entre pestañas, una renovación a la vez: el refresh rota y dos simultáneas se invalidarían.
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    this.renovando = (locks ? locks.request('certiapp-sesion', pedir) : pedir())
      .finally(() => { setTimeout(() => { this.renovando = null; }, 0); });
    return this.renovando;
  }

  private leer(clave: string): string | null {
    try { return localStorage.getItem(clave); } catch { return null; }
  }

  private borrarLegado(): void {
    try { localStorage.removeItem(this.TOKEN_KEY); localStorage.removeItem(this.REFRESH_KEY); } catch { /* bloqueado */ }
  }

  private clearStorage(): void {
    this.accessToken = null;
    this.borrarLegado();
    try { localStorage.removeItem(this.SESSION_KEY); } catch { /* bloqueado */ }
  }

  /** Invalida la cookie en el servidor; sin red, queda pendiente para la próxima vez. */
  private async cerrarEnServidor(): Promise<void> {
    try {
      await firstValueFrom(this.api.post('/auth/logout', {}).pipe(timeout(MS_SALIR)));
      localStorage.removeItem(this.SALIDA_PENDIENTE_KEY);
    } catch {
      try { localStorage.setItem(this.SALIDA_PENDIENTE_KEY, '1'); } catch { /* bloqueado */ }
    }
  }

  // ─── Sesión ───────────────────────────────────────────────────────────────

  /** Con la pista se pinta la app mientras llega el perfil completo (iniciar / refreshProfile). */
  private loadSession(): void {
    try {
      const s = localStorage.getItem(this.SESSION_KEY);
      if (!s) return;
      const p = JSON.parse(s) as PistaSesion;
      if (!p?.id || !p.role) return;
      this.currentUser.set({
        institution_name: null, email: '', phone: null, avatar_url: null, avatar_status: null,
        is_active: true, created_at: '', updated_at: '', ...p, full_name: p.full_name ?? '',
      });
    } catch {
      try { localStorage.removeItem(this.SESSION_KEY); } catch { /* bloqueado */ }
    }
  }

  private saveSession(user: User): void {
    const pista: PistaSesion = { id: user.id, role: user.role, full_name: user.full_name, ficha_registro_submitted_at: user.ficha_registro_submitted_at ?? null };
    try { localStorage.setItem(this.SESSION_KEY, JSON.stringify(pista)); } catch { /* bloqueado: la sesión dura lo que la pestaña */ }
    this.currentUser.set(user);
  }

  /** Inicio de sesión o registro correcto. */
  private entrar(res: AuthResponse): void {
    this.accessToken = res.accessToken;
    this.borrarLegado();
    try { localStorage.removeItem(this.SALIDA_PENDIENTE_KEY); } catch { /* bloqueado */ }
    this.saveSession(res.user);
  }

  // ─── Login ────────────────────────────────────────────────────────────────

  async login(email: string, password: string): Promise<{ success: boolean; error?: string }> {
    if (!this.isBrowser) return { success: false, error: 'No disponible en servidor.' };
    this.isLoading.set(true);
    try {
      const res = await firstValueFrom(
        this.api.post<AuthResponse>('/auth/login', { email, password })
      );
      this.entrar(res);
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: this.extractError(err) };
    } finally {
      this.isLoading.set(false);
    }
  }

  // ─── Registro ─────────────────────────────────────────────────────────────

  async register(data: {
    full_name: string;
    email: string;
    password: string;
    phone?: string;
    role?: UserRole;
    institution_name?: string;
  }): Promise<{ success: boolean; error?: string }> {
    if (!this.isBrowser) return { success: false, error: 'No disponible en servidor.' };
    this.isLoading.set(true);
    try {
      const res = await firstValueFrom(
        this.api.post<AuthResponse>('/auth/register', data)
      );
      this.entrar(res);
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: this.extractError(err) };
    } finally {
      this.isLoading.set(false);
    }
  }

  // ─── Obtener perfil actual ────────────────────────────────────────────────

  async refreshProfile(): Promise<void> {
    const token = this.getToken();
    if (!token) return;
    try {
      const user = await firstValueFrom(this.api.get<User>('/auth/me', token));
      this.saveSession(user);
    } catch (e) {
      // Sin red o servidor caído no es motivo para sacar a nadie: se sigue con el perfil guardado.
      const status = (e as { status?: number }).status ?? 0;
      if (esFallaDeRed(e) || status >= 500) return;
      await this.logout();
    }
  }

  // ─── Gestión de usuarios (solo admin) ────────────────────────────────────

  /**
   * @throws Error con un mensaje legible si la carga falla (por ejemplo, un
   *   error real del backend). A propósito NO se traga el error y devuelve
   *   `[]` en ese caso — un [] silencioso se ve exactamente igual en la UI
   *   que "no hay usuarios" y esconde el problema real. El llamador decide
   *   cómo mostrarlo.
   */
  async getAllUsers(): Promise<User[]> {
    const token = this.getToken();
    if (!token || !this.canManageUsers()) return [];
    try {
      return await firstValueFrom(this.api.get<User[]>('/users', token));
    } catch (err: any) {
      const backendMsg = err?.error?.message;
      const msg = Array.isArray(backendMsg) ? backendMsg.join(', ') : (backendMsg || err?.message || 'Error desconocido');
      throw new Error(msg);
    }
  }

  async updateUser(userId: string, data: Partial<User>): Promise<boolean> {
    const token = this.getToken();
    if (!token) return false;
    try {
      await firstValueFrom(this.api.patch(`/users/${userId}`, data, token));
      return true;
    } catch {
      return false;
    }
  }

  /** El usuario actual corrige sus propios datos (nombre, teléfono, institución) y se refresca la sesión. */
  async actualizarMisDatos(data: { full_name: string; phone: string | null; institution_name: string | null }): Promise<{ ok: boolean; error?: string }> {
    const token = this.getToken();
    const me = this.currentUser();
    if (!token || !me) return { ok: false, error: 'No hay sesión activa.' };
    try {
      await firstValueFrom(this.api.patch(`/users/${me.id}`, data, token));
      await this.refreshProfile();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: apiErrorMessage(err) };
    }
  }

  /** Sube (o reemplaza) la foto de perfil del usuario actual y refresca la sesión. */
  /**
   * `faceCheck`, si se pasa, es el resultado (ya calculado en el navegador
   * con MediaPipe) del análisis automático de la foto — se envía solo como
   * referencia informativa para el aviso que recibe el admin; el backend no
   * depende de él para nada de seguridad.
   */
  async uploadAvatar(file: File, faceCheck?: unknown | null): Promise<{ ok: boolean; avatar_url?: string; error?: string }> {
    const token = this.getToken();
    const me = this.currentUser();
    if (!token || !me) return { ok: false, error: 'No hay sesión activa.' };

    const fd = new FormData();
    fd.append('file', file);
    if (faceCheck) fd.append('face_check', JSON.stringify(faceCheck));
    try {
      const updated = await firstValueFrom(
        this.api.postFormData<User>(`/users/${me.id}/avatar`, fd, token),
      );
      this.saveSession({ ...me, avatar_url: updated.avatar_url });
      return { ok: true, avatar_url: updated.avatar_url ?? undefined };
    } catch (err: unknown) {
      return { ok: false, error: this.extractError(err) };
    }
  }

  /** Un admin valida o rechaza la foto de perfil de un usuario (revisión humana). */
  async reviewAvatar(userId: string, action: 'validated' | 'rejected'): Promise<boolean> {
    const token = this.getToken();
    if (!token || !this.canManageUsers()) return false;
    try {
      await firstValueFrom(this.api.patch(`/users/${userId}/avatar-review`, { action }, token));
      return true;
    } catch {
      return false;
    }
  }

  async toggleUserActive(userId: string): Promise<boolean> {
    const token = this.getToken();
    if (!token || !this.canManageUsers()) return false;
    try {
      await firstValueFrom(this.api.patch(`/users/${userId}/toggle-active`, {}, token));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Cambia el rol. Dar el rol de super admin puede quedar pendiente de que otro
   * super admin lo apruebe: entonces `pendiente` es true y `message` lo explica.
   */
  async changeUserRole(userId: string, role: UserRole, motivo?: string): Promise<{ ok: boolean; pendiente: boolean; message: string }> {
    const token = this.getToken();
    if (!token || !this.canManageUsers()) return { ok: false, pendiente: false, message: 'No tienes permisos para esta acción.' };
    try {
      const r = await firstValueFrom(this.api.patch<{ pendiente?: boolean; message?: string }>(`/users/${userId}/role`, { role, ...(motivo ? { motivo } : {}) }, token));
      return { ok: true, pendiente: !!r?.pendiente, message: r?.message ?? '' };
    } catch (err: unknown) {
      return { ok: false, pendiente: false, message: this.extractError(err) };
    }
  }

  // ─── Ficha de Registro general (una sola vez por cuenta) ──────────────────

  /** Obtiene la propia Ficha de Registro del usuario autenticado (cualquier rol). */
  async getMyFichaRegistro(): Promise<{
    full_name: string;
    ficha_registro_data: Record<string, any> | null;
    ficha_registro_submitted_at: string | null;
  } | null> {
    const token = this.getToken();
    if (!token) return null;
    try {
      return await firstValueFrom(
        this.api.get<{
          full_name: string;
          ficha_registro_data: Record<string, any> | null;
          ficha_registro_submitted_at: string | null;
        }>('/auth/me/ficha-registro', token)
      );
    } catch {
      return null;
    }
  }

  /** Obtiene la Ficha de Registro completa de un usuario (solo admin). */
  async getFichaRegistro(userId: string): Promise<{
    full_name: string;
    ficha_registro_data: Record<string, any> | null;
    ficha_registro_submitted_at: string | null;
  } | null> {
    const token = this.getToken();
    if (!token || !this.canManageUsers()) return null;
    try {
      return await firstValueFrom(
        this.api.get<{
          full_name: string;
          ficha_registro_data: Record<string, any> | null;
          ficha_registro_submitted_at: string | null;
        }>(`/users/${userId}/ficha-registro`, token)
      );
    } catch {
      return null;
    }
  }

  async submitFichaRegistro(formData: Record<string, any>): Promise<boolean> {
    const token = this.getToken();
    if (!token) return false;
    try {
      const user = await firstValueFrom(
        this.api.patch<User>('/auth/me/ficha-registro', { form_data: formData }, token)
      );
      this.saveSession(user);
      return true;
    } catch {
      return false;
    }
  }

  // ─── Cambio de contraseña propia ───────────────────────────────────────────────

  async changeMyPassword(
    currentPassword: string,
    newPassword: string,
    confirmPassword: string,
  ): Promise<{ success: boolean; message: string }> {
    const token = this.getToken();
    if (!token) return { success: false, message: 'No autenticado.' };
    try {
      const res = await firstValueFrom(
        this.api.post<{ message: string }>(
          '/auth/me/change-password',
          { current_password: currentPassword, new_password: newPassword, confirm_password: confirmPassword },
          token,
        )
      );
      return { success: true, message: res.message ?? 'Contraseña actualizada correctamente.' };
    } catch (err: unknown) {
      return { success: false, message: this.extractError(err) };
    }
  }

  // ─── Restablecer contraseña de otro usuario (solo SUPER_ADMIN) ──────────────────────

  async resetUserPassword(userId: string, newPassword: string): Promise<boolean> {
    const token = this.getToken();
    if (!token || !this.isSuperAdmin()) return false;
    try {
      await firstValueFrom(
        this.api.patch(`/users/${userId}/reset-password`, { new_password: newPassword }, token)
      );
      return true;
    } catch {
      return false;
    }
  }

  // ─── Eliminar usuario (solo SUPER_ADMIN, requiere su propia contraseña) ────

  async deleteUser(userId: string, password: string, motivo?: string): Promise<{ success: boolean; message: string; pendiente?: boolean }> {
    const token = this.getToken();
    if (!token) return { success: false, message: 'No autenticado.' };
    if (!this.isSuperAdmin()) return { success: false, message: 'No tienes permisos para esta acción.' };
    try {
      const res = await firstValueFrom(
        this.api.delete<{ message: string; pendiente?: boolean }>(`/users/${userId}`, token, { password, ...(motivo ? { motivo } : {}) })
      );
      return { success: true, message: res.message ?? 'Usuario eliminado correctamente.', pendiente: !!res.pendiente };
    } catch (err: unknown) {
      return { success: false, message: this.extractError(err) };
    }
  }

  // ─── Logout ───────────────────────────────────────────────────────────────

  async logout(): Promise<void> {
    this.currentUser.set(null);
    if (this.isBrowser) {
      this.clearStorage();
      // Copias del día y borradores pueden tener datos personales. Lo pendiente de
      // enviar se conserva (es de quien lo capturó y se envía cuando vuelva a entrar).
      void vaciar('copias', 'borradores');
      // La cookie es httpOnly: solo el servidor la puede borrar.
      await this.cerrarEnServidor();
    }
    this.router.navigate(['/']);
  }

  /**
   * El backend rechazó la sesión (desactivada, rol cambiado o cerrada desde
   * administración): se borra localmente sin llamar a /auth/logout y el login
   * muestra el motivo.
   */
  sesionCerrada(motivo: string): void {
    this.currentUser.set(null);
    if (!this.isBrowser) return;
    this.clearStorage();
    // Los borradores se conservan: la sesión venció, no se quiso salir (y son de este usuario).
    void vaciar('copias');
    try { sessionStorage.setItem(this.AVISO_SESION_KEY, motivo); } catch { /* sin almacenamiento: solo se redirige */ }
    void this.router.navigate(['/login']);
  }

  /** Motivo del último cierre de sesión forzado (se lee una sola vez). */
  tomarAvisoSesion(): string {
    if (!this.isBrowser) return '';
    try {
      const motivo = sessionStorage.getItem(this.AVISO_SESION_KEY) ?? '';
      sessionStorage.removeItem(this.AVISO_SESION_KEY);
      return motivo;
    } catch { return ''; }
  }

  // ─── Helper: extraer mensaje de error HTTP ────────────────────────────────

  /** Igual que el resto de servicios: incluye el caso "sin conexión" (status 0). */
  private extractError(err: unknown): string {
    return apiErrorMessage(err);
  }
}
