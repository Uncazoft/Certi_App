import { nombrePdf } from '../../core/utils/nombre-pdf';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { CapacitacionService, ItemDelCandidato, MiCurso, MiCursoDetalle } from '../../core/services/capacitacion.service';
import { PdfService } from '../../core/services/pdf.service';
import { AuthService } from '../../core/services/auth.service';
import { PdfPreviewDialogService } from '../../shared/pdf-preview-dialog/pdf-preview-dialog.service';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { apiErrorMessage } from '../../core/utils/api-error';

const ESTADO_ASISTENCIA: Record<string, string> = { presente: 'Presente', tarde: 'Tarde', justificado: 'Justificado', ausente: 'Ausente' };

/**
 * Mis cursos (candidato): sus capacitaciones. En línea: secciones y
 * elementos con su estado (hecho, disponible o bloqueado con el motivo) y
 * "Marcar como terminado". Presencial: sus sesiones y su asistencia. Al
 * terminar, descarga su constancia de participación.
 */
@Component({
  selector: 'app-mis-cursos',
  standalone: true,
  imports: [EstadoComponent],
  templateUrl: './mis-cursos.component.html',
  styleUrl: './mis-cursos.component.css',
})
export class MisCursosComponent implements OnInit {
  private readonly svc = inject(CapacitacionService);
  private readonly pdf = inject(PdfService);
  private readonly auth = inject(AuthService);
  private readonly pdfPreview = inject(PdfPreviewDialogService);

  cursos = signal<MiCurso[]>([]);
  cargando = signal(true);
  error = signal('');
  aviso = signal('');
  detalle = signal<MiCursoDetalle | null>(null);
  marcando = signal<string | null>(null);
  conConstancia = computed(() => this.cursos().filter((c) => !!c.constancia).length);
  enProgreso = computed(() => this.cursos().filter((c) => !c.constancia).length);

  async ngOnInit() { await this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try { this.cursos.set(await this.svc.misCursos()); }
    catch (e) { this.error.set(apiErrorMessage(e)); }
    finally { this.cargando.set(false); }
  }

  async abrir(c: MiCurso) {
    this.aviso.set('');
    try { this.detalle.set(await this.svc.miCurso(c.enrollment_id)); }
    catch (e) { this.aviso.set(apiErrorMessage(e)); }
  }

  cerrar() { this.detalle.set(null); void this.cargar(); }

  modalidad(m: string) { return m === 'en_linea' ? 'En línea' : 'Presencial'; }
  asistencia(e: string | null) { return e ? ESTADO_ASISTENCIA[e] ?? e : 'Sin registro'; }
  hora(t: string | null) { return t ? t.slice(0, 5) : ''; }
  fecha(f: string | null) {
    if (!f) return '';
    const [a, m, d] = f.slice(0, 10).split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  /** Solo enlaces https (lo demás no se abre). */
  enlace(i: ItemDelCandidato) {
    const u = i.contenido?.url ?? '';
    return /^https:\/\//i.test(u) ? u : null;
  }

  async marcar(i: ItemDelCandidato) {
    const d = this.detalle();
    if (!d || this.marcando()) return;
    this.marcando.set(i.id);
    const r = await this.svc.marcar(i.id, i.estado !== 'hecho');
    this.marcando.set(null);
    if (!r.ok) { this.aviso.set(r.error ?? 'No se pudo guardar tu avance.'); return; }
    if (r.data?.constancia && !d.constancia) this.aviso.set('🎉 ¡Terminaste el curso! Tu constancia de participación ya está lista.');
    try { this.detalle.set(await this.svc.miCurso(d.enrollment_id)); } catch (e) { this.aviso.set(apiErrorMessage(e)); }
  }

  async verConstancia(enrollmentId: string, folio: string) {
    try {
      const url = await this.pdf.getFormatoBlobUrl('constancia', enrollmentId, this.auth.getToken());
      this.pdfPreview.open({ title: 'Constancia de participación', blobUrl: url, fileName: nombrePdf('Constancia de participación', this.detalle()?.curso, folio) });
    } catch { this.aviso.set('No se pudo generar tu constancia. Intenta de nuevo.'); }
  }
}
