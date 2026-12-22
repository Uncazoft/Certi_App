import { Component, computed, input, output, signal } from '@angular/core';
import { acceptDe, ayudaDe, validarArchivo } from '../../core/utils/politica-archivos';

export interface TipoDocumento { value: string; label: string; requirement?: 'required' | 'optional'; hint?: string }
export interface DocumentoPanel {
  id: string; type: string; file_name: string; status: 'pending' | 'validated' | 'rejected'; motivo?: string | null;
}
export type EstadoTipo = 'validated' | 'pending' | 'rejected' | 'missing';

/** Estado de un tipo de documento según lo que ya se subió (el mejor gana). */
export function estadoTipo(docs: DocumentoPanel[], tipo: string): EstadoTipo {
  const d = docs.filter((x) => x.type === tipo);
  if (!d.length) return 'missing';
  if (d.some((x) => x.status === 'validated')) return 'validated';
  if (d.some((x) => x.status === 'pending')) return 'pending';
  return 'rejected';
}

const ETIQUETA_TIPO: Record<EstadoTipo, string> = {
  validated: 'Validado', pending: 'Pendiente de revisión', rejected: 'Rechazado — vuelve a subirlo', missing: 'No subido',
};
const ETIQUETA_DOC: Record<string, string> = { pending: 'Pendiente', validated: 'Validado', rejected: 'Rechazado' };

/**
 * Subida de documentos con el mismo diseño para todos los roles (candidato y
 * evaluador): lista de requisitos, aviso de faltantes, fila de subida y archivos.
 */
@Component({
  selector: 'app-documentos-panel',
  standalone: true,
  styleUrl: './documentos-panel.component.css',
  template: `
@if (intro()) { <p class="doc-intro">{{ intro() }}</p> }

@if (error()) {
<div class="doc-warning" role="alert">
  <span>{{ error() }}</span>
  <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" (click)="reintentar.emit()" style="margin-left:auto">Reintentar</button>
</div>
}
@if (aviso()) { <div class="doc-warning" role="alert">{{ aviso() }}</div> }
@if (faltantes().length) {
<div class="doc-warning">⚠️ Te falta subir: {{ faltantes() }} (obligatorio).</div>
}

<div class="doc-checklist">
  @for (t of tipos(); track t.value) {
  <div class="doc-checklist-row">
    <span class="doc-checklist-label">{{ t.label }}
      @if (t.hint) { <small class="doc-hint">{{ t.hint }}</small> }
    </span>
    @if (t.requirement === 'required') { <span class="doc-req-badge required">Obligatorio</span> }
    @else if (t.requirement === 'optional') { <span class="doc-req-badge optional">Opcional</span> }
    <span class="doc-status-chip" [class]="estado(t.value)">{{ etiquetaTipo[estado(t.value)] }}</span>
  </div>
  }
</div>

<div class="doc-upload-row">
  <select [value]="tipo()" (change)="tipoElegido.set($any($event.target).value)" aria-label="Tipo de documento">
    @for (t of tipos(); track t.value) { <option [value]="t.value">{{ t.label }}</option> }
  </select>
  <label class="doc-file-picker" [class.has-file]="!!archivo()">
    <input #entrada type="file" class="sr-only" [accept]="acceptDe('documento')" aria-describedby="doc-ayuda" (change)="elegir($event)">
    <span class="doc-file-btn">{{ archivo() ? 'Cambiar archivo' : 'Seleccionar archivo' }}</span>
    <span class="doc-file-name" [title]="archivo()?.name || 'Ningún archivo seleccionado'">{{ archivo()?.name || 'Ningún archivo seleccionado' }}</span>
  </label>
  <button type="button" class="ui-btn ui-btn--primary ui-btn--sm" [disabled]="!archivo() || subiendo()" (click)="enviar(entrada)">
    {{ subiendo() ? 'Subiendo…' : 'Subir documento' }}
  </button>
</div>
<span class="ui-file-hint" id="doc-ayuda">{{ ayudaDe('documento') }}</span>

@if (!docs().length) {
<div class="doc-vacio"><span aria-hidden="true">📄</span><p>Aún no has subido documentos.</p></div>
} @else {
<div class="doc-list">
  @for (d of docs(); track d.id) {
  <div class="doc-row">
    <div class="doc-info">
      <div class="doc-name">{{ etiqueta(d.type) }}</div>
      @if (puedeVer()) {
      <button type="button" class="doc-meta doc-link" (click)="ver.emit(d)" title="Ver archivo">{{ d.file_name }}</button>
      } @else {
      <div class="doc-meta">{{ d.file_name }}</div>
      }
      @if (d.status === 'rejected' && d.motivo) { <div class="doc-meta doc-observaciones">Por corregir: {{ d.motivo }}</div> }
    </div>
    <span class="doc-status-chip" [class]="d.status">{{ etiquetaDoc[d.status] ?? d.status }}</span>
    @if (puedeEliminar() && d.status !== 'validated') {
    <button type="button" class="doc-quitar" (click)="eliminar.emit(d)" [attr.aria-label]="'Eliminar ' + d.file_name">Eliminar</button>
    }
  </div>
  }
</div>
}
`,
})
export class DocumentosPanelComponent {
  protected readonly acceptDe = acceptDe;
  protected readonly ayudaDe = ayudaDe;
  protected readonly etiquetaTipo = ETIQUETA_TIPO;
  protected readonly etiquetaDoc = ETIQUETA_DOC;

  tipos = input.required<TipoDocumento[]>();
  docs = input.required<DocumentoPanel[]>();
  intro = input('');
  subiendo = input(false);
  /** Error al cargar la lista (muestra "Reintentar"). */
  error = input<string | null>(null);
  puedeVer = input(false);
  puedeEliminar = input(false);

  subir = output<{ tipo: string; archivo: File }>();
  ver = output<DocumentoPanel>();
  eliminar = output<DocumentoPanel>();
  reintentar = output<void>();

  readonly tipoElegido = signal<string | null>(null);
  // Sin elección explícita: el primer obligatorio que falta (o rechazado); si no hay, el primero.
  readonly tipo = computed(() => this.tipoElegido()
    ?? this.tipos().find((t) => t.requirement === 'required' && ['missing', 'rejected'].includes(this.estado(t.value)))?.value
    ?? this.tipos()[0]?.value ?? '');
  readonly archivo = signal<File | null>(null);
  readonly aviso = signal('');

  /** Obligatorios sin subir o rechazados (lo pendiente de revisión ya cuenta como entregado). */
  readonly faltantes = computed(() => this.tipos()
    .filter((t) => t.requirement === 'required' && ['missing', 'rejected'].includes(this.estado(t.value)))
    .map((t) => t.label).join(', '));

  estado(tipo: string): EstadoTipo { return estadoTipo(this.docs(), tipo); }
  etiqueta(tipo: string) { return this.tipos().find((t) => t.value === tipo)?.label ?? tipo; }

  elegir(e: Event) {
    const input = e.target as HTMLInputElement;
    const archivo = input.files?.[0] ?? null;
    const motivo = archivo && validarArchivo(archivo, 'documento');
    this.aviso.set(motivo || '');
    if (motivo) input.value = '';
    this.archivo.set(motivo ? null : archivo);
  }

  enviar(entrada: HTMLInputElement) {
    const archivo = this.archivo();
    if (!archivo) return;
    this.subir.emit({ tipo: this.tipo(), archivo });
    this.archivo.set(null);
    this.tipoElegido.set(null); // al refrescar la lista pasa solo al siguiente que falta
    entrada.value = '';
  }
}
