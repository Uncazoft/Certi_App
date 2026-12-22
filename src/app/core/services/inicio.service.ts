import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

/** Tipos de GET /api/inicio (conocer_serve/src/inicio). */
export type ActorTurno = 'CANDIDATO' | 'EVALUADOR' | 'ADMIN';

export interface PasoTurno { actor: ActorTurno; etapa: string; accion: string; detalle?: string }

export interface TurnoExpediente {
  estado: 'en_curso' | 'terminado' | 'cancelado';
  etapaActual: string | null;
  pasos: PasoTurno[];
  /** Desde cuándo está en esta etapa: informativo, no es un plazo. */
  desde: string | null;
}

/** GET /inicio/ruta/:id — cada etapa con su estado y motivo, vistas por el candidato. */
export type EstadoRuta = 'hecha' | 'te_toca' | 'en_espera' | 'bloqueada' | 'pendiente';
export interface EtapaRuta { codigo: string; nombre: string; estado: EstadoRuta; motivo: string | null }

export interface ExpedienteInicio {
  id: string;
  folio: string;
  status: string;
  estandar: { codigo: string; nombre: string } | null;
  candidato: string | null;
  evaluador: string | null;
  grupo: string | null;
  email?: string | null;
  /** activa | suspendida */
  inscripcion?: string;
  suspendidoMotivo?: string | null;
  turno: TurnoExpediente;
  etapaNombre?: string | null;
  /** En participantes de un grupo y en la ruta: estado de cada etapa. */
  ruta?: EtapaRuta[];
  misPasos: PasoTurno[];
  fase: { id: string; titulo: string } | null;
  avance: { hechas: number; total: number };
  evaluacion: { fecha: string | null; fin: string | null; lugar: string | null; horario: string | null; modalidad: string | null } | null;
  /** Inicio del evaluador: al candidato ya se le recordó en las últimas horas. */
  recordadoHoy?: boolean;
}

export interface FichaInicio {
  id: string; estandar_id?: string; estandar_codigo: string | null; estandar_nombre: string | null;
  status: string; motivo_rechazo: string | null; submitted_at: string | null; created_at: string;
}
export interface CertificadoInicio {
  id: string; process_id: string | null; folio: string; verification_token: string; status: string; issued_at: string;
}

export interface InicioCandidato {
  rol: 'CANDIDATO';
  expedientes: ExpedienteInicio[];
  fichas: FichaInicio[];
  certificados: CertificadoInicio[];
}

export interface AgendaItem {
  process_id: string; folio: string; candidato: string | null; estandar: string | null;
  fecha: string | null; fin: string | null; lugar: string | null; horario: string | null; modalidad: string | null;
}
export type EstadoCredencial = 'vigente' | 'por_vencer' | 'vencida' | 'revocada' | 'cancelada';
/** Acreditación del evaluador que requiere atención (por vencer o vencida). */
export interface CredencialAlerta {
  id: string;
  tipo: 'EVALUATOR_CREDENTIAL' | 'STANDARD';
  nombre: string;
  codigo: string | null;
  expires_at: string | null;
  estado: EstadoCredencial;
  dias: number | null;
  /** Expedientes abiertos que dependen de ella. */
  afectados: number;
  /** Evaluaciones acordadas después de la fecha de vencimiento. */
  evaluacionesDespues: { process_id: string; candidato: string; fecha: string | null }[];
}
export interface InicioEvaluador {
  rol: 'EVALUADOR';
  expedientes: ExpedienteInicio[];
  agenda: AgendaItem[];
  documentos: { pendientes: number; rechazados: number };
  credenciales?: CredencialAlerta[];
}

/** GET /api/inicio/evaluadores (solo administración). */
export interface CargaEvaluador {
  id: string; nombre: string; correo: string; activo: boolean;
  activos: number; leToca: number; esperandoCandidato: number; evidenciasPorRevisar: number; evaluacionesSemana: number;
  porFase: { id: string; total: number }[];
  estandares: string[];
  credencialGeneral: { estado: EstadoCredencial; expires_at: string | null; dias: number | null } | null;
  atencion: { nombre: string; estado: EstadoCredencial; expires_at: string | null; dias: number | null }[];
}
export interface CargaEvaluadores { evaluadores: CargaEvaluador[]; sinEvaluador: number; promedio: number }

export interface CasoBandeja { id?: string; process_id?: string; nombre: string; detalle?: string | null; desde: string | null }
export interface FilaBandeja { clave: string; titulo: string; destino: string; total: number; masAntigua: string | null; casos: CasoBandeja[] }
export interface InicioAdmin {
  rol: 'ADMIN' | 'SUPER_ADMIN';
  bandeja: FilaBandeja[];
  porFase: { id: string; titulo: string; total: number }[];
  sinMovimiento: { process_id: string; folio: string; candidato: string | null; evaluador: string | null; etapa: string | null; desde: string | null }[];
  actividad: { id: string; type: string; title: string; message: string; read: boolean; created_at: string }[];
  auditoria?: { id: string; action: string; entity_type: string | null; created_at: string; users: { full_name: string } | null }[];
}

export type RespuestaInicio = InicioCandidato | InicioEvaluador | InicioAdmin;

@Injectable({ providedIn: 'root' })
export class InicioService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  /** Carga de trabajo y acreditaciones de cada evaluador. @throws Error con el mensaje del backend. */
  async cargaEvaluadores(): Promise<CargaEvaluadores> {
    return firstValueFrom(this.api.get<CargaEvaluadores>('/inicio/evaluadores', this.auth.getToken() ?? ''));
  }

  /** Le recuerda al candidato lo que le toca. @throws Error con el mensaje del backend (p. ej. "ya se le recordó hoy"). */
  async recordar(processId: string): Promise<{ message: string }> {
    return firstValueFrom(this.api.post<{ message: string }>(`/inicio/recordar/${processId}`, {}, this.auth.getToken() ?? ''));
  }

  /** Ruta del candidato: estado y motivo de cada etapa. @throws Error con el mensaje del backend. */
  async ruta(processId: string): Promise<{ turno: TurnoExpediente; ruta: EtapaRuta[] }> {
    return firstValueFrom(this.api.get<{ turno: TurnoExpediente; ruta: EtapaRuta[] }>(`/inicio/ruta/${processId}`, this.auth.getToken() ?? ''));
  }

  /** Expedientes de un grupo con su turno (pestaña Participantes). @throws Error con el mensaje del backend. */
  async participantesDeGrupo(groupId: string): Promise<ExpedienteInicio[]> {
    return firstValueFrom(this.api.get<ExpedienteInicio[]>(`/inicio/grupos/${groupId}/participantes`, this.auth.getToken() ?? ''));
  }

  /** @throws Error para que la vista distinga un fallo de carga de "no hay nada". */
  async cargar(): Promise<RespuestaInicio> {
    return firstValueFrom(this.api.get<RespuestaInicio>('/inicio', this.auth.getToken() ?? ''));
  }
}
