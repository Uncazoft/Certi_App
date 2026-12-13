import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators, AbstractControl } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { PendingEstandarService } from '../../core/services/pending-estandar.service';

/** Al menos 3 caracteres que no sean espacios. */
function nombreValido(control: AbstractControl) {
  return String(control.value ?? '').trim().length >= 3 ? null : { nombre: true };
}

function passwordMatch(control: AbstractControl) {
  const p = control.get('password')?.value;
  const c = control.get('confirmarPassword')?.value;
  return p === c ? null : { passwordMismatch: true };
}

import { ConfiguracionService } from '../../core/services/configuracion.service';
@Component({
  selector: 'app-registro',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './registro.html',
  styleUrl: './registro.css'
})
export class RegistroComponent {
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private auth = inject(AuthService);
  /** Registro cerrado o sistema en mantenimiento: se avisa en lugar de mostrar el formulario. */
  readonly config = inject(ConfiguracionService);
  constructor() { void this.config.cargarPublica(); }

  /** Certificación elegida en el catálogo público — tras entrar se abre su Ficha de Registro. */
  pendingEstandar = inject(PendingEstandarService).get();

  showPassword = signal(false);
  showConfirm = signal(false);
  error = signal('');
  loading = signal(false);

  form = this.fb.group({
    full_name: ['', [nombreValido]],
    // Validators.email acepta "a@b"; el servidor exige dominio con punto.
    email:     ['', [Validators.required, Validators.email, Validators.pattern(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/)]],
    phone:     ['', [Validators.pattern(/^\d{10}$/), Validators.maxLength(10)]],
    password:  ['', [Validators.required, Validators.minLength(8)]],
    confirmarPassword: ['', Validators.required],
  }, { validators: passwordMatch });

  get f() { return this.form.controls; }
  get passwordMismatch() {
    return this.form.hasError('passwordMismatch') && this.form.get('confirmarPassword')?.touched;
  }

  togglePassword() { this.showPassword.update(v => !v); }
  toggleConfirm()  { this.showConfirm.update(v => !v); }

  async onSubmit() {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.loading.set(true);
    this.error.set('');

    const v = this.form.value;
    const result = await this.auth.register({
      full_name: v.full_name!.trim(),
      email:     v.email!.trim(),
      phone:     v.phone || undefined,
      password:  v.password!,
      role:      'CANDIDATO',
    });

    this.loading.set(false);
    if (result.success) {
      this.router.navigate(['/dashboard']);
    } else {
      this.error.set(result.error ?? 'Error al registrar.');
    }
  }
}
