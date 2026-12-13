import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { EstandaresService, Estandar } from '../../core/services/estandares.service';

/** Opción para quien todavía no define el estándar. */
const SIN_ESTANDAR = 'Aún no lo sé';

/** Al menos 2 letras que no sean espacios (el servidor recorta). */
const conTexto = (c: AbstractControl) => (String(c.value ?? '').trim().length >= 2 ? null : { texto: true });

/** Solicitud de cotización del módulo público: no requiere cuenta. */
import { ConfiguracionService } from '../../core/services/configuracion.service';
@Component({
  selector: 'app-quote-request-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './quote-request-form.component.html',
  styleUrl: './quote-request-form.component.css',
})
export class QuoteRequestFormComponent {
  private readonly api = inject(ApiService);
  private readonly fb = inject(FormBuilder);
  private readonly estandaresSvc = inject(EstandaresService);
  /** Si la administración apagó las cotizaciones, el formulario no se muestra. */
  readonly config = inject(ConfiguracionService);
  constructor() { void this.config.cargarPublica(); }

  readonly sinEstandar = SIN_ESTANDAR;
  estandares = signal<Estandar[]>([]);

  open = signal(false);
  sending = signal(false);
  sent = signal(false);
  error = signal('');

  form = this.fb.group({
    nombre: ['', [conTexto, Validators.maxLength(150)]],
    // Validators.email acepta "a@b"; el servidor exige dominio con punto.
    correo: ['', [Validators.required, Validators.email, Validators.pattern(/^\s*[^\s@]+@[^\s@]+\.[^\s@]{2,}\s*$/)]],
    telefono: ['', Validators.maxLength(30)],
    organizacion: ['', [conTexto, Validators.maxLength(200)]],
    estandar: ['', Validators.required],
    participantes: [null as number | null, [Validators.required, Validators.min(1), Validators.max(100000)]],
    mensaje: ['', Validators.maxLength(2000)],
    acepta_privacidad: [false, Validators.requiredTrue],
    website: [''],
  });

  /** Abre el formulario y carga el catálogo de estándares. */
  async abrir() {
    this.open.set(true);
    if (!this.estandares().length) this.estandares.set(await this.estandaresSvc.listPublic());
  }

  invalid(name: string): boolean {
    const c = this.form.get(name);
    return !!c && c.invalid && c.touched;
  }

  async submit() {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.sending.set(true);
    this.error.set('');
    const v = this.form.getRawValue();
    try {
      await firstValueFrom(this.api.post('/public/quote-requests', {
        nombre: v.nombre,
        correo: v.correo,
        telefono: v.telefono || undefined,
        organizacion: v.organizacion,
        estandar: v.estandar,
        participantes: Number(v.participantes),
        mensaje: v.mensaje || undefined,
        acepta_privacidad: v.acepta_privacidad,
        website: v.website || undefined,
      }));
      this.sent.set(true);
    } catch (err: any) {
      const msg = err?.error?.message;
      this.error.set(Array.isArray(msg) ? msg.join(', ') : (msg ?? 'No se pudo enviar tu solicitud. Intenta de nuevo.'));
    }
    this.sending.set(false);
  }
}
