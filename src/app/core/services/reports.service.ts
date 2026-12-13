import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

export interface ExpedienteIncompleto { id: string; folio: string; candidato: string; estandar: string; evaluador: string; faltantes: string[] }
export interface EvaluadorResumen {
  id: string; nombre: string; correo: string; telefono: string | null; activo: boolean; estandares: string[];
  candidatos: number; procesos_activos: number; procesos_concluidos: number; documentos_pendientes: number;
}
/** Visión global (Super Admin). */
export interface VistaGlobal {
  porMes: { mes: string; iniciados: number; concluidos: number }[];
  porEstandar: { codigo: string; nombre: string; procesos: number; competentes: number }[];
  tasaCompetencia: number | null;
  diasPromedio: number | null;
  embudo: { etapa: string; total: number }[];
}

export interface ReportSummary {
  global?: VistaGlobal;
  candidatos_registrados: number;
  fichas: { enviadas: number; validadas: number; rechazadas: number };
  procesos: { pendientes: number; concluidos: number; cancelados: number };
  competentes: number;
  todavia_no_competentes: number;
  expedientes_incompletos: ExpedienteIncompleto[];
  encuestas: {
    recibidas: number; promedio_general: number | null;
    evaluacion: { respuestas: number; promedio: number | null };
    certificacion: { respuestas: number; promedio: number | null };
  };
  evaluadores: EvaluadorResumen[];
}
export interface ProcessPhoto { id: string; url: string | null; descripcion: string | null; fecha: string; folio: string; candidato: string; estandar: string }
export interface QuoteRequest {
  id: string; nombre: string; correo: string; telefono: string | null; organizacion: string | null; estandar: string | null;
  participantes: number | null; mensaje: string | null; status: 'nueva' | 'atendida'; created_at: string;
}

@Injectable({ providedIn: 'root' })
export class ReportsService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private token() { return this.auth.getToken() ?? ''; }

  /** @throws Error para distinguir un fallo de carga de un reporte en ceros. */
  async summary(): Promise<ReportSummary> {
    return firstValueFrom(this.api.get<ReportSummary>('/reports/summary', this.token()));
  }

  async photos(): Promise<ProcessPhoto[]> {
    try { return await firstValueFrom(this.api.get<ProcessPhoto[]>('/reports/photos', this.token())); }
    catch { return []; }
  }

  async quoteRequests(): Promise<QuoteRequest[]> {
    try { return await firstValueFrom(this.api.get<QuoteRequest[]>('/quote-requests', this.token())); }
    catch { return []; }
  }

  async setQuoteStatus(id: string, status: 'nueva' | 'atendida'): Promise<boolean> {
    try { await firstValueFrom(this.api.patch(`/quote-requests/${id}`, { status }, this.token())); return true; }
    catch { return false; }
  }

  /** Descarga el informe general en CSV. */
  async downloadCsv(): Promise<boolean> {
    try {
      const headers = new HttpHeaders({ Authorization: `Bearer ${this.token()}` });
      const blob = await firstValueFrom(this.http.get(`${environment.apiUrl}/reports/processes.csv`, { headers, responseType: 'blob' }));
      this.save(blob, 'informe-procesos.csv');
      return true;
    } catch { return false; }
  }

  /** Descarga el respaldo de un expediente en JSON (sus enlaces a archivos duran 30 minutos). */
  async downloadBackup(processId: string, folio: string): Promise<boolean> {
    try {
      const data = await firstValueFrom(this.api.get(`/reports/processes/${processId}/backup`, this.token()));
      this.save(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `respaldo-${folio}.json`);
      return true;
    } catch { return false; }
  }

  private save(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }
}
