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

export interface ExpedienteInicio {
  id: string;
  folio: string;
  status: string;
  estandar: { codigo: string; nombre: string } | null;
  candidato: string | null;
  evaluador: string | null;
  grupo: string | null;
  turno: TurnoExpediente;
  misPasos: PasoTurno[];
  fase: { id: string; titulo: string } | null;
  avance: { hechas: number; total: number };
  evaluacion: { fecha: string | null; fin: string | null; lugar: string | null; horario: string | null; modalidad: string | null } | null;
}

export interface FichaInicio {
  id: string; estandar_codigo: string | null; estandar_nombre: string | null;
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
export interface InicioEvaluador {
  rol: 'EVALUADOR';
  expedientes: ExpedienteInicio[];
  agenda: AgendaItem[];
  documentos: { pendientes: number; rechazados: number };
}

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

  /** @throws Error para que la vista distinga un fallo de carga de "no hay nada". */
  async cargar(): Promise<RespuestaInicio> {
    return firstValueFrom(this.api.get<RespuestaInicio>('/inicio', this.auth.getToken() ?? ''));
  }
}
