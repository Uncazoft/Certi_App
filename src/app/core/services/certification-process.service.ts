import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { QualifiedEvaluator } from './certifications.service';
import { apiErrorMessage } from '../utils/api-error';
import { IntentosService } from './intentos';

export type ProcessStatus =
  | 'PREPARACION' | 'DIAGNOSTICO' | 'EVALUACION' | 'DICTAMEN' | 'RESULTADOS'
  | 'TRAMITE' | 'EMISION' | 'CIERRE' | 'AUN_NO_COMPETENTE' | 'CANCELADO';

export type StageStatus = 'pending' | 'in_progress' | 'completed' | 'skipped';

export interface ProcessStage {
  id: string;
  process_id: string;
  stage_code: string;
  status: StageStatus;
  started_at: string | null;
  completed_at: string | null;
  completed_by: string | null;
  notes: string | null;
  metadata: Record<string, unknown> | null;
  certification_stage_catalog?: { name: string; description: string | null; stage_order: number } | null;
  /** El candidato puede verla: "Derechos y obligaciones" siempre; las demás cuando el evaluador le da permiso. */
  candidate_access?: boolean;
  /** Inverso de candidate_access (bloqueada para el candidato). */
  locked?: boolean;
}

/** Ficha técnica del Estándar de Competencia (la captura el admin). */
export interface EstandarFicha {
  id: string;
  codigo: string;
  nombre: string;
  categoria?: string | null;
  fecha_dof?: string | null;
  nivel?: string | null;
  proposito?: string | null;
  puntaje_minimo?: number | null;
  url_estandar?: string | null;
  elementos?: { numero: number; nombre: string }[];
}

export interface CertificationProcess {
  id: string;
  folio: string;
  application_id: string;
  participant_id: string;
  estandar_id: string;
  course_id: string;
  group_id: string | null;
  evaluator_id: string;
  status: ProcessStatus;
  completed_at: string | null;
  created_at: string;
  /** El candidato solo puede abrir su expediente cuando el evaluador (o un admin) lo habilita explícitamente. */
  candidate_enabled: boolean;
  estandares?: { codigo: string; nombre: string } | null;
  courses?: { name: string; code: string } | null;
  groups?: { id: string; name: string } | null;
  participants?: { full_name: string; email: string } | null;
  users?: { id: string; full_name: string; email: string } | null;
}

/** GET /certification-process/mine/planes: el plan de cada expediente del evaluador. */
export interface PlanResumen {
  process_id: string;
  status: 'borrador' | 'propuesto' | 'aprobado' | string;
  planned_start: string | null;
  planned_end: string | null;
  location: string | null;
  modality: string | null;
  evaluacion?: { lugar?: string; fecha?: string; horario?: string } | null;
}

export interface FormarGrupoRequest {
  estandar_id: string;
  ficha_ids: string[];
  course_id: string;
  group_id?: string;
  /** Crear un grupo nuevo con estos datos (en lugar de group_id). */
  nuevo_grupo?: {
    name: string; sede?: string; modalidad?: string; horario?: string;
    start_date?: string; end_date?: string; capacity?: number; convocatoria_id?: string;
  };
  evaluator_id: string;
}

export interface VistaPreviaCodigo {
  grupo: {
    nombre: string; estandar: string | null; sede: string | null; modalidad: string | null; horario: string | null;
    inicio: string | null; fin: string | null; evaluador: string | null;
  };
  lleno: boolean;
  /** Por qué no puede unirse (ficha sin validar, ya tiene proceso, grupo lleno…); null si sí puede. */
  motivo: string | null;
}

/** Resultado por expediente de una acción en lote. */
export interface ResultadoLote { process_id: string; folio?: string; ok: boolean; error?: string }

export interface FormarGrupoResultItem {
  ficha_id: string;
  ok: boolean;
  process_id?: string;
  folio?: string;
  group_id?: string | null;
  error?: string;
}

export interface CertificationProcessDetail extends CertificationProcess {
  stages: ProcessStage[];
  participant: { id: string; full_name: string; email: string; phone: string | null; user_id: string } | null;
  estandar: EstandarFicha | null;
  course: { id: string; name: string; code: string } | null;
  group: { id: string; name: string } | null;
  evaluator: { id: string; full_name: string; email: string } | null;
  judgment: { result: 'competente' | 'aun_no_competente'; final_score: number | null; observations: string | null; issued_at: string } | null;
}

/** Avance de un candidato en la vista del grupo. */
export interface AvanceCandidato {
  process_id: string;
  folio: string;
  nombre: string;
  email: string | null;
  status: string;
  etapas: Record<string, string>;
  derechos_aceptados: boolean;
  diagnostico: { estado: 'pendiente' | 'enviado' | 'calificado'; modalidad: string | null; resultado: string | null };
  carta_firmada: boolean;
  plan: string | null;
  evidencias: { total: number; pendientes: number; validadas: number; rechazadas: number; productos_entregados: number };
  instrumento: { evaluados: number; total: number };
  juicio: string | null;
  resultados: { presentados: boolean; conforme: boolean | null };
  tramite: string | null;
}

export interface AvanceGrupo {
  grupo: { id: string; nombre: string };
  estandar: { codigo: string; nombre: string } | null;
  productos_requeridos: number;
  etapas: { code: string; nombre: string; orden: number; visible: boolean; siempre_visible: boolean; completados: number }[];
  candidatos: AvanceCandidato[];
}

@Injectable({ providedIn: 'root' })
export class CertificationProcessService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly intentos = inject(IntentosService);
  private token() { return this.auth.getToken() ?? ''; }

  async getQualifiedEvaluators(estandarId: string): Promise<QualifiedEvaluator[]> {
    try {
      return await firstValueFrom(this.api.get<QualifiedEvaluator[]>(`/certification-process/qualified-evaluators?estandar_id=${estandarId}`, this.token()));
    } catch { return []; }
  }

  async create(applicationId: string, evaluatorId: string): Promise<{ ok: boolean; data: CertificationProcessDetail | null; error?: string }> {
    try {
      const data = await firstValueFrom(
        this.api.post<CertificationProcessDetail>('/certification-process', { application_id: applicationId, evaluator_id: evaluatorId }, this.token())
      );
      return { ok: true, data };
    } catch (err: unknown) { return { ok: false, data: null, error: this.extractError(err) }; }
  }

  /** Vista del grupo: etapas abiertas y avance de cada candidato. @throws Error con el mensaje del backend. */
  async avanceGrupo(groupId: string): Promise<AvanceGrupo> {
    try { return await firstValueFrom(this.api.get<AvanceGrupo>(`/certification-process/grupos/${groupId}/avance`, this.token())); }
    catch (err: unknown) { throw new Error(this.extractError(err)); }
  }

  /** @throws Error con el mensaje del backend. */
  async planesMios(): Promise<PlanResumen[]> {
    try { return await firstValueFrom(this.api.get<PlanResumen[]>('/certification-process/mine/planes', this.token())); }
    catch (err: unknown) { throw new Error(this.extractError(err)); }
  }

  async listMine(status?: string): Promise<CertificationProcess[]> {
    const qs = status ? `?status=${status}` : '';
    try { return await firstValueFrom(this.api.get<CertificationProcess[]>(`/certification-process/mine${qs}`, this.token())); }
    catch (err: unknown) { throw new Error(this.extractError(err)); }
  }

  async listAll(status?: string): Promise<CertificationProcess[]> {
    const qs = status ? `?status=${status}` : '';
    try { return await firstValueFrom(this.api.get<CertificationProcess[]>(`/certification-process${qs}`, this.token())); }
    catch (err: unknown) { throw new Error(this.extractError(err)); }
  }

  async getOne(id: string): Promise<CertificationProcessDetail | null> {
    try { return await firstValueFrom(this.api.get<CertificationProcessDetail>(`/certification-process/${id}`, this.token())); }
    catch { return null; }
  }

  /**
   * Acción compuesta "Formar Grupo": a partir de fichas de registro ya
   * validadas, crea la solicitud de cada candidato, la aprueba con el
   * curso/grupo elegido y le asigna el evaluador de una sola vez —
   * reemplaza tener que abrir la solicitud de cada candidato una por una.
   */
  async formarGrupo(dto: FormarGrupoRequest): Promise<{ ok: boolean; data: FormarGrupoResultItem[] | null; error?: string }> {
    try {
      const data = await firstValueFrom(
        this.api.post<FormarGrupoResultItem[]>('/certification-process/formar-grupo', dto, this.token(), this.intentos.contexto(`formar-grupo:${dto.estandar_id}`))
      );
      return { ok: true, data };
    } catch (err: unknown) { return { ok: false, data: null, error: this.extractError(err) }; }
  }

  /**
   * Cancela el proceso de un candidato (ADMIN) — libera también la
   * solicitud origen, así vuelve a estar disponible para "Formar Grupo".
   */
  async cancelProcess(id: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.post(`/certification-process/${id}/cancel`, {}, this.token()));
      return { ok: true };
    } catch (err: unknown) { return { ok: false, error: this.extractError(err) }; }
  }

  /** Elimina definitivamente un grupo ya cancelado (todos sus candidatos en CANCELADO). Solo admin. */
  async deleteCancelledGroup(processIds: string[], groupId?: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.post('/certification-process/delete-group', { process_ids: processIds, group_id: groupId }, this.token()));
      return { ok: true };
    } catch (err: unknown) { return { ok: false, error: this.extractError(err) }; }
  }

  /** Mueve expedientes a otro grupo; forzarCupo exige motivo. */
  async moverDeGrupo(processIds: string[], groupId: string, forzarCupo = false, motivo?: string): Promise<{ ok: boolean; data?: ResultadoLote[]; error?: string }> {
    try {
      const data = await firstValueFrom(this.api.post<ResultadoLote[]>('/certification-process/mover-grupo',
        { process_ids: processIds, group_id: groupId, forzar_cupo: forzarCupo, motivo }, this.token(), this.intentos.contexto(`mover:${groupId}`)));
      return { ok: true, data };
    } catch (err: unknown) { return { ok: false, error: this.extractError(err) }; }
  }

  /** Suspende (con motivo) o reactiva la inscripción de expedientes. */
  async cambiarInscripcion(processIds: string[], estado: 'activa' | 'suspendida', motivo?: string): Promise<{ ok: boolean; data?: ResultadoLote[]; error?: string }> {
    try {
      const data = await firstValueFrom(this.api.post<ResultadoLote[]>('/certification-process/inscripcion',
        { process_ids: processIds, estado, motivo }, this.token(), this.intentos.contexto(`inscripcion:${estado}`)));
      return { ok: true, data };
    } catch (err: unknown) { return { ok: false, error: this.extractError(err) }; }
  }

  /** Candidato: datos del grupo de un código y si puede unirse. @throws Error con el mensaje del backend. */
  vistaPreviaCodigo(codigo: string): Promise<VistaPreviaCodigo> {
    return firstValueFrom(this.api.post<VistaPreviaCodigo>('/certification-process/unirse/vista-previa', { codigo }, this.token()));
  }

  /** Candidato: se une al grupo y empieza su expediente. @throws Error con el mensaje del backend. */
  unirseConCodigo(codigo: string): Promise<{ process_id: string; folio: string; grupo: string }> {
    return firstValueFrom(this.api.post<{ process_id: string; folio: string; grupo: string }>('/certification-process/unirse', { codigo }, this.token(), this.intentos.contexto(`unirse:${codigo}`)));
  }

  extractError(err: unknown): string {
    return apiErrorMessage(err);
  }
}
