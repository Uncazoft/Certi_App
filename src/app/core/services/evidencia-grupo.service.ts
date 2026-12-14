import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { apiErrorMessage } from '../utils/api-error';
import { IntentosService, Intento, conIntento } from './intentos';

export type TipoEvidenciaGrupo = 'foto_evaluacion' | 'lista_asistencia' | 'otra';

export interface EvidenciaGrupo {
  id: string;
  tipo: TipoEvidenciaGrupo;
  descripcion: string | null;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  /** Fecha y hora que registró la cámara (hora local del teléfono, sin zona). */
  tomada_at: string | null;
  /** Hora del servidor al recibirla. */
  subido_at: string;
  subido_por: string | null;
  url: string | null;
  puede_borrar: boolean;
}

export interface EvidenciasDeGrupo {
  grupo: { id: string; nombre: string | null };
  horas_para_borrar: number;
  evidencias: EvidenciaGrupo[];
}

/** Evidencia de la evaluación por grupo: la sube el evaluador del grupo; la ven él y el Admin. */
@Injectable({ providedIn: 'root' })
export class EvidenciaGrupoService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly intentos = inject(IntentosService);
  private token() { return this.auth.getToken() ?? ''; }

  /** @throws Error con el mensaje del servidor. */
  async listar(groupId: string): Promise<EvidenciasDeGrupo> {
    try { return await firstValueFrom(this.api.get<EvidenciasDeGrupo>(`/grupos/${groupId}/evidencia`, this.token())); }
    catch (e) { throw new Error(apiErrorMessage(e)); }
  }

  async subir(groupId: string, file: File, tipo: TipoEvidenciaGrupo, descripcion?: string, intento?: Intento): Promise<{ ok: boolean; error?: string }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('tipo', tipo);
    if (descripcion?.trim()) fd.append('descripcion', descripcion.trim());
    try {
      await firstValueFrom(this.api.postFormData(`/grupos/${groupId}/evidencia`, fd, this.token(),
        conIntento(intento ?? this.intentos.para(`evidencia-grupo:${groupId}:${file.name}:${file.size}:${file.lastModified}`))));
      return { ok: true };
    } catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }

  async eliminar(groupId: string, id: string, motivo?: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await firstValueFrom(this.api.delete(`/grupos/${groupId}/evidencia/${id}`, this.token(), motivo ? { motivo } : {}));
      return { ok: true };
    } catch (e) { return { ok: false, error: apiErrorMessage(e) }; }
  }
}
