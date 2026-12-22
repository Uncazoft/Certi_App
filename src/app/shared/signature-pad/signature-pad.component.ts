import { Component, ElementRef, ViewChild, signal, output, input, inject, OnInit } from '@angular/core';
import { FirmaGuardadaService } from '../../core/services/evaluacion-presencial.service';
import { CommonModule } from '@angular/common';

/**
 * Lienzo de firma reutilizable (mismo patrón que ya usaba
 * ficha-registro-page.component.ts, extraído para reusarlo también en el
 * expediente de certificación). Emite el dataURL PNG cada vez que cambia.
 */
/** Trazo mínimo para aceptar una firma (px de recorrido). */
const TRAZO_MINIMO = 60;

@Component({
  selector: 'app-signature-pad',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './signature-pad.component.html',
  styleUrl: './signature-pad.component.css',
})
export class SignaturePadComponent implements OnInit {
  label = input('Firma');
  /**
   * Solo en recuadros donde firma el evaluador: ofrece su firma guardada
   * (si la administración habilitó la opción). Nunca en los del candidato.
   */
  guardada = input(false);
  readonly firmaGuardada = inject(FirmaGuardadaService);
  usandoGuardada = signal(false);
  guardandoComoMia = signal('');

  /** El evaluador eligió dibujar otra firma en lugar de la registrada. */
  dibujarOtra = signal(false);

  ngOnInit() {
    // Si el evaluador ya registró su firma, se usa sola: no la vuelve a dibujar en cada punto.
    if (this.guardada()) {
      void this.firmaGuardada.cargar().then(() => {
        const f = this.firmaGuardada.firma();
        if (this.firmaGuardada.habilitada() && f && !this.signatureData()) {
          this.signatureData.set(f);
          this.usandoGuardada.set(true);
          this.changed.emit(f);
        }
      });
    }
  }

  /** Mostrar el recuadro para firmar distinto a la firma registrada (solo esta vez). */
  firmarDistinto() {
    this.dibujarOtra.set(true);
    this.usandoGuardada.set(false);
    this.signatureData.set(null);
    this.canvasReady.set(false);
    this.changed.emit(null);
  }

  /** Volver a usar la firma registrada después de "Firmar distinto". */
  volverAGuardada() {
    const f = this.firmaGuardada.firma();
    if (!f) return;
    this.dibujarOtra.set(false);
    this.signatureData.set(f);
    this.usandoGuardada.set(true);
    this.changed.emit(f);
  }

  /** Pone la firma guardada en el recuadro (y la emite como si se hubiera dibujado). */
  usarGuardada() {
    const f = this.firmaGuardada.firma();
    if (!f) return;
    this.initCanvas();
    const canvas = this.sigCanvas?.nativeElement;
    if (canvas && this.ctx) {
      const img = new Image();
      img.onload = () => {
        const r = canvas.getBoundingClientRect();
        this.ctx!.clearRect(0, 0, canvas.width, canvas.height);
        const escala = Math.min(r.width / img.width, r.height / img.height, 1);
        const w = img.width * escala, h = img.height * escala;
        this.ctx!.drawImage(img, (r.width - w) / 2, (r.height - h) / 2, w, h);
      };
      img.src = f;
    }
    this.signatureData.set(f);
    this.usandoGuardada.set(true);
    this.changed.emit(f);
  }

  /** Guarda lo que se acaba de dibujar como la firma del evaluador. */
  async guardarComoMia() {
    const f = this.signatureData();
    if (!f) return;
    try {
      await this.firmaGuardada.guardar(f);
      this.guardandoComoMia.set('Guardada como tu firma.');
      // Ya registrada: este recuadro (y todos los demás) la usan sola.
      this.dibujarOtra.set(false);
      this.usandoGuardada.set(true);
      this.changed.emit(f);
    }
    catch { this.guardandoComoMia.set('No se pudo guardar la firma.'); }
  }

  changed = output<string | null>();

  @ViewChild('sigCanvas') sigCanvas!: ElementRef<HTMLCanvasElement>;
  private ctx: CanvasRenderingContext2D | null = null;
  private drawing = false;
  /** QA-0063: largo total del trazo (px); un toque accidental no cuenta como firma. */
  private trazo = 0;
  private ultimo: { x: number; y: number } | null = null;
  trazoCorto = signal(false);
  signatureData = signal<string | null>(null);
  canvasReady = signal(false);

  /** Prepara el lienzo (al primer toque) y, si viene de ese toque, empieza el trazo ahí mismo. */
  initCanvas(inicio?: PointerEvent) {
    const canvas = this.sigCanvas?.nativeElement;
    if (!canvas) return;
    if (!this.canvasReady()) {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      this.ctx = canvas.getContext('2d');
      if (!this.ctx) return;
      this.ctx.scale(dpr, dpr);
      this.ctx.strokeStyle = '#1a1a2e';
      this.ctx.lineWidth = 2.5;
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.canvasReady.set(true);

      // Eventos de puntero: dedo, mouse o lápiz con el mismo código.
      canvas.addEventListener('pointerdown', (e) => this.empezar(e));
      canvas.addEventListener('pointermove', (e) => {
        if (!this.drawing) return;
        e.preventDefault();
        const p = this.pos(e); this.ctx!.lineTo(p.x, p.y); this.ctx!.stroke();
        if (this.ultimo) this.trazo += Math.hypot(p.x - this.ultimo.x, p.y - this.ultimo.y);
        this.ultimo = p;
      });
      const terminar = () => { if (this.drawing) { this.drawing = false; this.capture(); } };
      canvas.addEventListener('pointerup', terminar);
      canvas.addEventListener('pointercancel', terminar);
      // El primer toque llegó antes de existir los listeners: se dibuja desde aquí.
      if (inicio) this.empezar(inicio);
    }
  }

  private pos(e: PointerEvent) {
    const r = this.sigCanvas.nativeElement.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private empezar(e: PointerEvent) {
    if (!this.ctx || this.drawing) return;
    e.preventDefault();
    this.drawing = true;
    this.sigCanvas.nativeElement.setPointerCapture?.(e.pointerId);
    const p = this.pos(e);
    this.ultimo = p;
    this.ctx.beginPath(); this.ctx.moveTo(p.x, p.y);
    // Un toque sin mover deja un punto (p. ej. el punto de una "i").
    this.ctx.lineTo(p.x + 0.1, p.y + 0.1); this.ctx.stroke();
  }

  private capture() {
    const canvas = this.sigCanvas?.nativeElement;
    if (!canvas) return;
    const corto = this.trazo < TRAZO_MINIMO;
    this.trazoCorto.set(corto);
    if (corto) { this.signatureData.set(null); this.changed.emit(null); return; }
    const dataUrl = canvas.toDataURL('image/png');
    this.usandoGuardada.set(false);
    this.guardandoComoMia.set('');
    this.signatureData.set(dataUrl);
    this.changed.emit(dataUrl);
  }

  clear() {
    const canvas = this.sigCanvas?.nativeElement;
    if (!canvas || !this.ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    this.ctx.clearRect(0, 0, rect.width * dpr, rect.height * dpr);
    this.trazo = 0;
    this.trazoCorto.set(false);
    this.signatureData.set(null);
    this.usandoGuardada.set(false);
    this.guardandoComoMia.set('');
    this.changed.emit(null);
  }
}
