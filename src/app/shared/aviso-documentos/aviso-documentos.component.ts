import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { DOCUMENT_TYPES, DocumentosRequeridos, DocumentsService } from '../../core/services/documents.service';

/**
 * Aviso de documentos obligatorios (INE, CURP y fotografía) para quien se certifica.
 *  · Sin subirlos: no puede enviar su Ficha de Registro (aviso de alto, con botón para subirlos).
 *  · Subidos pero sin validar: no puede entrar a un grupo (aviso informativo).
 * El servidor aplica la misma regla; este aviso solo explica por qué y lleva a resolverlo.
 */
@Component({
  selector: 'app-aviso-documentos',
  standalone: true,
  template: `
    @if (datos(); as d) {
      @if (d.falta_subir.length) {
      <div class="ad ad--alto" role="alert">
        <span class="ad-icono" aria-hidden="true">⚠️</span>
        <div class="ad-texto">
          @if (d.rechazados?.length) {
            <strong>La administración rechazó {{ d.rechazados!.length === 1 ? 'un documento' : 'documentos' }}: vuelve a subirlo</strong>
            @for (r of d.rechazados; track r.type) {
              <p><b>{{ nombres([r.type]) }}:</b> {{ r.motivo || 'Sin motivo indicado.' }}</p>
            }
          } @else {
            <strong>Antes de continuar, sube tus documentos obligatorios</strong>
            <p>Te falta: {{ nombres(d.falta_subir) }}. {{ contexto() === 'ficha' ? 'Sin ellos no puedes enviar tu Ficha de Registro.' : 'Sin ellos no puedes avanzar en tu certificación.' }}</p>
          }
        </div>
        <button type="button" class="ui-btn ui-btn--primary ui-btn--sm ad-btn" (click)="subir.emit()">{{ d.rechazados?.length ? 'Volver a subir' : 'Subir documentos' }}</button>
      </div>
      } @else if (d.falta_validar.length && contexto() !== 'ficha') {
      <div class="ad ad--info" role="status">
        <span class="ad-icono" aria-hidden="true">🕑</span>
        <div class="ad-texto">
          <strong>Tus documentos están en revisión</strong>
          <p>Falta que la administración valide: {{ nombres(d.falta_validar) }}. Podrás entrar a un grupo en cuanto queden validados.</p>
        </div>
        <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm ad-btn" (click)="subir.emit()">Ver mis documentos</button>
      </div>
      }
    }
  `,
  styles: [`
    .ad { display: flex; align-items: center; gap: .85rem; flex-wrap: wrap; padding: .9rem 1.1rem; margin-bottom: 1.1rem;
      border-radius: var(--radius-md, 12px); border: 1px solid; }
    .ad--alto { background: var(--amber-50, #fffbeb); border-color: var(--amber-300, #fcd34d); color: var(--amber-900, #78350f); }
    .ad--info { background: var(--slate-50, #f8fafc); border-color: var(--slate-200, #e2e8f0); color: var(--slate-700, #334155); }
    .ad-icono { font-size: 1.35rem; line-height: 1; }
    .ad-texto { flex: 1 1 16rem; min-width: 0; }
    .ad-texto strong { display: block; font-size: var(--fs-body, .95rem); }
    .ad-texto p { margin: .2rem 0 0; font-size: var(--fs-body-sm, .85rem); line-height: 1.45; }
    .ad-btn { flex: none; }
  `],
})
export class AvisoDocumentosComponent implements OnInit {
  private readonly svc = inject(DocumentsService);

  /** 'ficha': solo importa haberlos subido. 'general': también avisa si faltan por validar. */
  contexto = input<'ficha' | 'general'>('general');
  /** Pide abrir "Mis documentos". */
  subir = output<void>();
  /** Lo que respondió el servidor, para que la pantalla que lo usa pueda bloquear acciones. */
  estado = output<DocumentosRequeridos>();

  readonly datos = signal<DocumentosRequeridos | null>(null);
  /** ¿Le falta subir alguno? (bloquea enviar la ficha). */
  readonly faltaSubir = computed(() => (this.datos()?.falta_subir.length ?? 0) > 0);

  ngOnInit() { void this.cargar(); }

  async cargar() {
    try {
      const d = await this.svc.requeridos();
      this.datos.set(d);
      this.estado.emit(d);
    } catch {
      // Sin respuesta no se muestra aviso: el servidor sigue aplicando la regla al enviar.
      this.datos.set(null);
    }
  }

  nombres(tipos: string[]) {
    return tipos.map((t) => DOCUMENT_TYPES.find((d) => d.value === t)?.label ?? t).join(', ');
  }
}
