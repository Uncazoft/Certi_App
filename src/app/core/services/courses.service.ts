import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { apiErrorMessage } from '../utils/api-error';
import { IntentosService } from './intentos';

export interface Program {
  id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

export interface Course {
  id: string;
  program_id: string | null;
  estandar_id: string;
  name: string;
  code: string;
  description: string | null;
  duration_hours: number;
  modality: string | null;
  is_active: boolean;
  created_at: string;
  /** certificacion (por defecto) o capacitacion (Fase 8). */
  tipo?: 'certificacion' | 'capacitacion';
  modalidad_curso?: 'presencial' | 'en_linea' | null;
  programs?: { id: string; name: string } | null;
  groups?: Group[];
}

export interface Group {
  id: string;
  course_id: string;
  evaluator_id: string | null;
  name: string;
  code: string | null;
  start_date: string | null;
  end_date: string | null;
  capacity: number | null;
  /** El valor por defecto en la base de datos es 'abierto'; el resto de
   * valores válidos depende del CHECK constraint real de la tabla `groups`. */
  status: string;
  created_at: string;
  /** Versión para no pisar cambios de otra persona (concurrencia optimista). */
  updated_at?: string | null;
  sede?: string | null;
  modalidad?: ModalidadGrupo | null;
  horario?: string | null;
  /** propia: el candidato no ve a los demás integrantes. */
  visibilidad?: 'propia' | 'integrantes';
  /** Creado al migrar para expedientes que no tenían grupo. */
  historico?: boolean;
  archivado_at?: string | null;
  convocatoria_id?: string | null;
  /** Solo llega a la administración. */
  clave_inscripcion?: string | null;
  inscripcion_abierta?: boolean;
  inscripcion_desde?: string | null;
  inscripcion_hasta?: string | null;
  courses?: { id: string; name: string; code: string; estandar_id?: string; tipo?: string } | null;
  users?: { id: string; full_name: string } | null;
}

/** Junta los grupos de una misma campaña (Moodle: agrupamientos). */
export interface Convocatoria {
  id: string;
  nombre: string;
  descripcion: string | null;
  inicio: string | null;
  fin: string | null;
  archivada: boolean;
  created_at: string;
}

export type ModalidadGrupo = 'presencial' | 'en_linea' | 'mixta';
export const MODALIDADES_GRUPO: { id: ModalidadGrupo; etiqueta: string }[] = [
  { id: 'presencial', etiqueta: 'Presencial' },
  { id: 'en_linea', etiqueta: 'En línea' },
  { id: 'mixta', etiqueta: 'Mixta' },
];

export interface EligibleEvaluator {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
}

export interface CourseSession {
  id: string;
  group_id: string;
  session_date: string;
  start_time: string | null;
  end_time: string | null;
  topic: string | null;
  created_at: string;
  tipo?: TipoSesion | null;
  lugar?: string | null;
  cancelada?: boolean;
}

export type TipoSesion = 'alineacion' | 'diagnostico' | 'evaluacion' | 'resultados' | 'otra';
export const TIPOS_SESION: { id: TipoSesion; etiqueta: string }[] = [
  { id: 'alineacion', etiqueta: 'Alineación' },
  { id: 'diagnostico', etiqueta: 'Diagnóstico' },
  { id: 'evaluacion', etiqueta: 'Evaluación' },
  { id: 'resultados', etiqueta: 'Presentación de resultados' },
  { id: 'otra', etiqueta: 'Otra' },
];
export type EstadoAsistenciaSesion = 'presente' | 'tarde' | 'justificado' | 'ausente';

/** GET /groups/:id/sesiones */
export interface SesionConConteo extends CourseSession {
  conteo: Record<EstadoAsistenciaSesion | 'sin_registro', number>;
}
export interface IntegranteAsistencia {
  integrante_id: string; folio: string; nombre: string; email: string | null;
  asistio: number; justificadas: number; total: number; pct: number | null;
}
export interface RegistroSesion { integrante_id: string; estado: EstadoAsistenciaSesion; hora?: string; nota?: string; capturado_at?: string }
export interface ListaSesion {
  sesion: CourseSession;
  integrantes: { integrante_id: string; folio: string; nombre: string; email: string | null;
    registro: { estado: EstadoAsistenciaSesion; hora: string | null; nota: string | null; capturado_at: string } | null }[];
}

@Injectable({ providedIn: 'root' })
export class CoursesService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly intentos = inject(IntentosService);

  private token() { return this.auth.getToken() ?? ''; }

  // ─── Programs ────────────────────────────────────────────────────────────
  async getPrograms(): Promise<Program[]> {
    try { return await firstValueFrom(this.api.get<Program[]>('/programs', this.token())); }
    catch { return []; }
  }

  async createProgram(data: { name: string; description?: string }): Promise<Program | null> {
    try { return await firstValueFrom(this.api.post<Program>('/programs', data, this.token())); }
    catch { return null; }
  }

  async updateProgram(id: string, data: Partial<Program>): Promise<Program | null> {
    try { return await firstValueFrom(this.api.patch<Program>(`/programs/${id}`, data, this.token())); }
    catch { return null; }
  }

  async deleteProgram(id: string): Promise<boolean> {
    try { await firstValueFrom(this.api.delete(`/programs/${id}`, this.token())); return true; }
    catch { return false; }
  }

  // ─── Courses ─────────────────────────────────────────────────────────────
  async getCourses(): Promise<Course[]> {
    try { return await firstValueFrom(this.api.get<Course[]>('/courses', this.token())); }
    catch { return []; }
  }

  async getCourse(id: string): Promise<Course | null> {
    try { return await firstValueFrom(this.api.get<Course>(`/courses/${id}`, this.token())); }
    catch { return null; }
  }

  async createCourse(data: Partial<Course>): Promise<Course | null> {
    try { return await firstValueFrom(this.api.post<Course>('/courses', data, this.token())); }
    catch { return null; }
  }

  /** Igual que createCourse(), pero devuelve el mensaje real del backend en vez de tragárselo. */
  async createCourseChecked(data: Partial<Course>): Promise<{ ok: boolean; data: Course | null; error?: string }> {
    try {
      const result = await firstValueFrom(this.api.post<Course>('/courses', data, this.token()));
      return { ok: true, data: result };
    } catch (err: unknown) {
      return { ok: false, data: null, error: this.extractError(err) };
    }
  }

  private extractError(err: unknown): string {
    return apiErrorMessage(err);
  }

  async updateCourse(id: string, data: Partial<Course>): Promise<Course | null> {
    try { return await firstValueFrom(this.api.patch<Course>(`/courses/${id}`, data, this.token())); }
    catch { return null; }
  }

  async toggleCourse(id: string): Promise<Course | null> {
    try { return await firstValueFrom(this.api.patch<Course>(`/courses/${id}/toggle-active`, {}, this.token())); }
    catch { return null; }
  }

  async deleteCourse(id: string): Promise<boolean> {
    try { await firstValueFrom(this.api.delete(`/courses/${id}`, this.token())); return true; }
    catch { return false; }
  }

  // ─── Groups ──────────────────────────────────────────────────────────────
  async getGroups(courseId?: string): Promise<Group[]> {
    const qs = courseId ? `?course_id=${courseId}` : '';
    try { return await firstValueFrom(this.api.get<Group[]>(`/groups${qs}`, this.token())); }
    catch { return []; }
  }

  async createGroup(data: Partial<Group>): Promise<Group | null> {
    try { return await firstValueFrom(this.api.post<Group>('/groups', data, this.token())); }
    catch { return null; }
  }

  async updateGroup(id: string, data: Partial<Group>): Promise<Group | null> {
    try { return await firstValueFrom(this.api.patch<Group>(`/groups/${id}`, data, this.token())); }
    catch { return null; }
  }

  /** Como updateGroup, pero devuelve el mensaje del backend si falla (cupo, permisos…). */
  async updateGroupChecked(id: string, data: Partial<Group> & { version?: string }): Promise<{ ok: boolean; data?: Group; error?: string }> {
    try { return { ok: true, data: await firstValueFrom(this.api.patch<Group>(`/groups/${id}`, data, this.token())) }; }
    catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  /** Vacío si la migración de convocatorias aún no se corre. */
  async getConvocatorias(): Promise<Convocatoria[]> {
    try { return await firstValueFrom(this.api.get<Convocatoria[]>('/convocatorias', this.token())); }
    catch { return []; }
  }

  async createConvocatoria(data: { nombre: string; inicio?: string; fin?: string }): Promise<{ ok: boolean; data?: Convocatoria; error?: string }> {
    try { return { ok: true, data: await firstValueFrom(this.api.post<Convocatoria>('/convocatorias', data, this.token(), this.intentos.contexto('convocatoria'))) }; }
    catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  async updateConvocatoria(id: string, data: Partial<Convocatoria>): Promise<{ ok: boolean; error?: string }> {
    try { await firstValueFrom(this.api.patch(`/convocatorias/${id}`, data, this.token())); return { ok: true }; }
    catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  /** Genera o regenera el código para unirse al grupo (el anterior deja de servir). */
  async generarCodigo(id: string): Promise<{ ok: boolean; codigo?: string; version?: string; error?: string }> {
    try {
      const r = await firstValueFrom(this.api.post<{ clave_inscripcion: string; updated_at?: string }>(`/groups/${id}/codigo`, {}, this.token()));
      return { ok: true, codigo: r.clave_inscripcion, version: r.updated_at };
    } catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  async archiveGroup(id: string, archivar: boolean): Promise<{ ok: boolean; error?: string }> {
    try { await firstValueFrom(this.api.post(`/groups/${id}/archivar`, { archivar }, this.token())); return { ok: true }; }
    catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  async deleteGroupChecked(id: string): Promise<{ ok: boolean; error?: string }> {
    try { await firstValueFrom(this.api.delete(`/groups/${id}`, this.token())); return { ok: true }; }
    catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  async deleteGroup(id: string): Promise<boolean> {
    try { await firstValueFrom(this.api.delete(`/groups/${id}`, this.token())); return true; }
    catch { return false; }
  }

  /** Evaluadores que cuentan con la credencial de evaluador + la certificación del curso. */
  async getEligibleEvaluators(courseId: string): Promise<EligibleEvaluator[]> {
    try { return await firstValueFrom(this.api.get<EligibleEvaluator[]>(`/courses/${courseId}/eligible-evaluators`, this.token())); }
    catch { return []; }
  }

  // ─── Sessions ────────────────────────────────────────────────────────────
  async getSessions(groupId: string): Promise<CourseSession[]> {
    try { return await firstValueFrom(this.api.get<CourseSession[]>(`/sessions?group_id=${groupId}`, this.token())); }
    catch { return []; }
  }

  async createSession(data: { group_id: string; session_date: string; start_time?: string; end_time?: string; topic?: string }): Promise<CourseSession | null> {
    try { return await firstValueFrom(this.api.post<CourseSession>('/sessions', data, this.token())); }
    catch { return null; }
  }

  /** @throws Error (HttpErrorResponse) con el mensaje del backend. */
  sesionesDeGrupo(groupId: string): Promise<{ sesiones: SesionConConteo[]; resumen: IntegranteAsistencia[] }> {
    return firstValueFrom(this.api.get<{ sesiones: SesionConConteo[]; resumen: IntegranteAsistencia[] }>(`/groups/${groupId}/sesiones`, this.token()));
  }

  async crearSesion(data: Partial<CourseSession> & { group_id: string; session_date: string }): Promise<{ ok: boolean; error?: string }> {
    try { await firstValueFrom(this.api.post('/sessions', data, this.token(), this.intentos.contexto(`sesion:${data.group_id}`))); return { ok: true }; }
    catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  async actualizarSesion(id: string, data: Partial<CourseSession>): Promise<{ ok: boolean; error?: string }> {
    try { await firstValueFrom(this.api.patch(`/sessions/${id}`, data, this.token())); return { ok: true }; }
    catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  async borrarSesion(id: string): Promise<{ ok: boolean; error?: string }> {
    try { await firstValueFrom(this.api.delete(`/sessions/${id}`, this.token())); return { ok: true }; }
    catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  /** @throws Error (HttpErrorResponse) con el mensaje del backend. */
  listaDeSesion(id: string): Promise<ListaSesion> {
    return firstValueFrom(this.api.get<ListaSesion>(`/sessions/${id}/asistencia`, this.token()));
  }

  /** @throws Error (HttpErrorResponse): la cola sin conexión distingue "sin red" (status 0) de un rechazo. */
  guardarAsistenciaSesion(id: string, registros: RegistroSesion[]): Promise<{ integrante_id: string; ok: boolean; error?: string }[]> {
    return firstValueFrom(this.api.post<{ integrante_id: string; ok: boolean; error?: string }[]>(`/sessions/${id}/asistencia`, { registros }, this.token()));
  }

  async deleteSession(id: string): Promise<boolean> {
    try { await firstValueFrom(this.api.delete(`/sessions/${id}`, this.token())); return true; }
    catch { return false; }
  }
}
