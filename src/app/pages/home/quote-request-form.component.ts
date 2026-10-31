import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/services/api.service';

/** Solicitud de cotización del módulo público: no requiere cuenta. */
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

  open = signal(false);
  sending = signal(false);
  sent = signal(false);
  error = signal('');

  form = this.fb.group({
    nombre: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(150)]],
    correo: ['', [Validators.required, Validators.email]],
    telefono: ['', Validators.maxLength(30)],
    organizacion: ['', Validators.maxLength(200)],
    estandar: ['', Validators.maxLength(200)],
    participantes: [null as number | null, [Validators.min(1), Validators.max(100000)]],
    mensaje: ['', Validators.maxLength(2000)],
    acepta_privacidad: [false, Validators.requiredTrue],
    website: [''],
  });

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
        organizacion: v.organizacion || undefined,
        estandar: v.estandar || undefined,
        participantes: v.participantes ? Number(v.participantes) : undefined,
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
