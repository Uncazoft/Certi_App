import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { EvidenciaGrupo, EvidenciaGrupoService, EvidenciasDeGrupo, TipoEvidenciaGrupo } from '../../core/services/evidencia-grupo.service';
import { acceptDe, ayudaDe } from '../../core/utils/politica-archivos';

const TIPOS: { id: TipoEvidenciaGrupo; etiqueta: string }[] = [
  { id: 'foto_evaluacion', etiqueta: 'Foto de la evaluación' },
  { id: 'lista_asistencia', etiqueta: 'Lista de asistencia firmada' },
  { id: 'otra', etiqueta: 'Otra evidencia' },
];

/**
 * Evidencia de la evaluación del grupo: prueba de que la evaluación se llevó
 * a cabo y de que el evaluador estuvo ahí. El evaluador del grupo sube; él y
 * el Admin la ven. Los candidatos nunca la ven.
 */
import { ConfirmDialogService } from '../confirm-dialog/confirm-dialog.service';
@Component({
  selector: 'app-evidencia-grupo',
  standalone: true,
  templateUrl: './evidencia-grupo.component.html',
  styleUrl: './evidencia-grupo.component.css',
})
export class EvidenciaGrupoComponent implements OnInit {
  private readonly dialogo = inject(ConfirmDialogService);
  groupId = input.required<string>();
  /** Cuántas evidencias tiene el grupo (cada vez que se recarga la lista). */
  total = output<number>();

  private readonly svc = inject(EvidenciaGrupoService);
  private readonly auth = inject(AuthService);

  readonly tipos = TIPOS;
  readonly accept = acceptDe('evidencia');
  readonly ayuda = ayudaDe('evidencia');

  datos = signal<EvidenciasDeGrupo | null>(null);
  cargando = signal(true);
  error = signal('');
  aviso = signal<{ ok: boolean; texto: string } | null>(null);
  subiendo = signal(false);
  tipo = signal<TipoEvidenciaGrupo>('foto_evaluacion');
  descripcion = signal('');
  /** Evidencia que el Admin está por eliminar (pide motivo). */
  borrando = signal<string | null>(null);
  motivo = signal('');

  esEvaluador = computed(() => this.auth.userRole() === 'EVALUADOR');
  esAdmin = computed(() => this.auth.userRole() === 'ADMIN');

  async ngOnInit() { await this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try {
      const d = await this.svc.listar(this.groupId());
      this.datos.set(d);
      this.total.emit(d.evidencias.length);
    }
    catch (e) { this.error.set((e as Error).message); }
    this.cargando.set(false);
  }

  async subir(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const archivos = Array.from(input.files ?? []);
    input.value = '';
    if (!archivos.length) return;
    this.subiendo.set(true);
    this.aviso.set(null);
    let ok = 0;
    const errores: string[] = [];
    for (const f of archivos) {
      const r = await this.svc.subir(this.groupId(), f, this.tipo(), this.descripcion());
      if (r.ok) ok++; else errores.push(`${f.name}: ${r.error}`);
    }
    this.subiendo.set(false);
    if (ok) this.descripcion.set('');
    this.aviso.set(errores.length
      ? { ok: false, texto: errores.join(' · ') }
      : { ok: true, texto: `${ok} ${ok === 1 ? 'archivo subido' : 'archivos subidos'} a la evidencia del grupo.` });
    await this.cargar();
  }

  async eliminar(e: EvidenciaGrupo) {
    if (this.esAdmin()) {
      if (this.borrando() !== e.id) { this.borrando.set(e.id); this.motivo.set(''); return; }
      if (this.motivo().trim().length < 5) { this.aviso.set({ ok: false, texto: 'Escribe el motivo (al menos 5 caracteres).' }); return; }
    } else if (!(await this.dialogo.ask({ title: 'Eliminar evidencia', message: `¿Eliminar "${e.file_name}"?` }))) {
      return;
    }
    const r = await this.svc.eliminar(this.groupId(), e.id, this.esAdmin() ? this.motivo().trim() : undefined);
    this.borrando.set(null);
    this.aviso.set(r.ok ? { ok: true, texto: 'Evidencia eliminada.' } : { ok: false, texto: r.error ?? 'No se pudo eliminar.' });
    if (r.ok) await this.cargar();
  }

  esImagen(e: EvidenciaGrupo) { return !!e.mime_type?.startsWith('image/'); }
  etiquetaTipo(t: string) { return TIPOS.find((x) => x.id === t)?.etiqueta ?? t; }

  /** Hora del servidor, mostrada en la zona del equipo. */
  fechaServidor(iso: string) {
    return new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
  }

  /** La cámara guarda la hora local sin zona: se muestra tal cual. */
  fechaCamara(valor: string) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(valor);
    if (!m) return valor;
    const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    return `${Number(m[3])} ${meses[Number(m[2]) - 1]} ${m[1]}, ${m[4]}:${m[5]}`;
  }

  /** Hasta cuándo el evaluador puede eliminar lo que subió. */
  limiteBorrado(e: EvidenciaGrupo) {
    const horas = this.datos()?.horas_para_borrar ?? 24;
    return this.fechaServidor(new Date(Date.parse(e.subido_at) + horas * 3_600_000).toISOString());
  }
}
