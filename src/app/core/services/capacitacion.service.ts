import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { apiErrorMessage } from '../utils/api-error';
import { IntentosService } from './intentos';

/** Tipos de /api/capacitacion (conocer_serve/src/capacitacion). */
export type ModalidadCurso = 'presencial' | 'en_linea';
export type TipoItem = 'texto' | 'enlace' | 'video' | 'archivo';

export interface CursoCapacitacion {
  id: string;
  name: string;
  code: string;
  description: string | null;
  estandar_id: string;
  estandares?: { codigo: string; nombre: string } | null;
  modalidad_curso: ModalidadCurso;
  duration_hours: number | null;
  asistencia_minima: number;
  publicado: boolean;
  grupos?: number;
}

export interface ItemCurso {
  id: string;
  section_id: string;
  orden: number;
  tipo: TipoItem;
  titulo: string;
  contenido: { texto?: string; url?: string; descripcion?: string };
  requerido: boolean;
  visible: boolean;
  disponible_desde: string | null;
  requiere_anterior: boolean;
}

export interface SeccionCurso { id: string; orden: number; titulo: string; resumen: string | null; visible: boolean; items: ItemCurso[] }

export interface GrupoCapacitacion {
  id: string; name: string; sede: string | null; horario: string | null; start_date: string | null; end_date: string | null;
  capacity: number | null; archivado_at: string | null; evaluator_id: string | null; users?: { id: string; full_name: string } | null; inscritos: number;
}

export interface DetalleCurso { curso: CursoCapacitacion; secciones: SeccionCurso[]; grupos: GrupoCapacitacion[] }

export interface Avance { cumple: boolean; texto: string; pct: number | null }
export interface Constancia { folio: string; emitida_at: string; revocada_at?: string | null }

export interface ParticipanteCapacitacion {
  enrollment_id: string; status: string; nombre: string; email: string | null; avance: Avance | null; constancia: Constancia | null;
}

export interface MiCurso {
  enrollment_id: string; status: string; curso: string; descripcion: string | null; modalidad: ModalidadCurso; horas: number | null;
  asistencia_minima: number; grupo: string; sede: string | null; horario: string | null; inicio: string | null; fin: string | null;
  instructor: string | null; avance: Avance | null; constancia: Constancia | null;
}

export interface ItemDelCandidato {
  id: string; tipo: TipoItem; titulo: string; requerido: boolean; estado: 'hecho' | 'disponible' | 'bloqueado'; motivo: string | null;
  contenido: { texto?: string; url?: string; descripcion?: string } | null;
}

export interface MiCursoDetalle extends MiCurso {
  /** En línea sin publicar: por qué no hay contenido todavía. */
  aviso?: string;
  secciones?: { id: string; titulo: string; resumen: string | null; items: ItemDelCandidato[] }[];
  sesiones?: { id: string; fecha: string; inicio: string | null; fin: string | null; lugar: string | null; tema: string | null; asistencia: string | null }[];
}

type Resultado<T = unknown> = { ok: boolean; data?: T; error?: string };

@Injectable({ providedIn: 'root' })
export class CapacitacionService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly intentos = inject(IntentosService);
  private t() { return this.auth.getToken() ?? ''; }

  private async run<T>(p: Promise<T>): Promise<Resultado<T>> {
    try { return { ok: true, data: await p }; } catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  // ── Administración ── (las lecturas lanzan Error con el mensaje del backend)
  cursos(): Promise<CursoCapacitacion[]> { return firstValueFrom(this.api.get<CursoCapacitacion[]>('/capacitacion/cursos', this.t())); }
  detalle(id: string): Promise<DetalleCurso> { return firstValueFrom(this.api.get<DetalleCurso>(`/capacitacion/cursos/${id}`, this.t())); }
  crearCurso(d: Partial<CursoCapacitacion> & { modalidad: ModalidadCurso }) {
    return this.run(firstValueFrom(this.api.post<CursoCapacitacion>('/capacitacion/cursos', d, this.t(), this.intentos.contexto('cap-curso'))));
  }
  editarCurso(id: string, d: Partial<CursoCapacitacion>) { return this.run(firstValueFrom(this.api.patch(`/capacitacion/cursos/${id}`, d, this.t()))); }

  crearSeccion(cursoId: string, d: Partial<SeccionCurso>) { return this.run(firstValueFrom(this.api.post(`/capacitacion/cursos/${cursoId}/secciones`, d, this.t(), this.intentos.contexto(`cap-seccion:${cursoId}`)))); }
  editarSeccion(id: string, d: Partial<SeccionCurso>) { return this.run(firstValueFrom(this.api.patch(`/capacitacion/secciones/${id}`, d, this.t()))); }
  borrarSeccion(id: string) { return this.run(firstValueFrom(this.api.delete(`/capacitacion/secciones/${id}`, this.t()))); }
  crearItem(seccionId: string, d: Partial<ItemCurso>) { return this.run(firstValueFrom(this.api.post(`/capacitacion/secciones/${seccionId}/items`, d, this.t(), this.intentos.contexto(`cap-item:${seccionId}`)))); }
  editarItem(id: string, d: Partial<ItemCurso>) { return this.run(firstValueFrom(this.api.patch(`/capacitacion/items/${id}`, d, this.t()))); }
  borrarItem(id: string) { return this.run(firstValueFrom(this.api.delete(`/capacitacion/items/${id}`, this.t()))); }

  crearGrupo(cursoId: string, d: Partial<GrupoCapacitacion>) { return this.run(firstValueFrom(this.api.post(`/capacitacion/cursos/${cursoId}/grupos`, d, this.t(), this.intentos.contexto(`cap-grupo:${cursoId}`)))); }
  candidatos(q: string): Promise<{ id: string; full_name: string; email: string }[]> {
    return firstValueFrom(this.api.get<{ id: string; full_name: string; email: string }[]>(`/capacitacion/candidatos?q=${encodeURIComponent(q)}`, this.t()));
  }
  participantes(grupoId: string): Promise<ParticipanteCapacitacion[]> {
    return firstValueFrom(this.api.get<ParticipanteCapacitacion[]>(`/capacitacion/grupos/${grupoId}/participantes`, this.t()));
  }
  inscribir(grupoId: string, userIds: string[]) {
    return this.run(firstValueFrom(this.api.post<{ user_id: string; ok: boolean; error?: string }[]>(`/capacitacion/grupos/${grupoId}/inscribir`, { user_ids: userIds }, this.t(), this.intentos.contexto(`cap-inscribir:${grupoId}`))));
  }
  emitirConstancias(grupoId: string) {
    return this.run(firstValueFrom(this.api.post<{ enrollment_id: string; nombre: string; ok: boolean; folio?: string; error?: string }[]>(`/capacitacion/grupos/${grupoId}/constancias`, {}, this.t(), this.intentos.contexto(`cap-constancias:${grupoId}`))));
  }
  darDeBaja(enrollmentId: string) { return this.run(firstValueFrom(this.api.delete(`/capacitacion/inscripciones/${enrollmentId}`, this.t()))); }

  // ── Candidato ──
  misCursos(): Promise<MiCurso[]> { return firstValueFrom(this.api.get<MiCurso[]>('/capacitacion/mis-cursos', this.t())); }
  miCurso(id: string): Promise<MiCursoDetalle> { return firstValueFrom(this.api.get<MiCursoDetalle>(`/capacitacion/mis-cursos/${id}`, this.t())); }
  marcar(itemId: string, hecho: boolean) {
    return this.run(firstValueFrom(this.api.post<{ avance: Avance | null; constancia: Constancia | null }>(`/capacitacion/items/${itemId}/progreso`, { hecho }, this.t())));
  }
}
