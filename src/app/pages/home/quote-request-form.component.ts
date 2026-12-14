import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { EstandaresService, Estandar } from '../../core/services/estandares.service';

/** Opción para quien todavía no define el estándar. */
const SIN_ESTANDAR = 'Aún no lo sé';

/** Máximo de resultados que muestra el buscador de estándares. */
const MAX_RESULTADOS = 8;

/** Minúsculas y sin acentos, para buscar "atencion" y encontrar "Atención". */
const normalizar = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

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

  // ─── Buscador de estándares (combobox) ────────────────────────────────────
  /** Lo que la persona escribe en el buscador. */
  busqueda = signal('');
  /** ¿Está abierta la lista de resultados? */
  listaAbierta = signal(false);
  /** Opción resaltada con el teclado (0 = "Aún no lo sé"). */
  activo = signal(0);

  /** Coincidencias por código o nombre; con el buscador vacío, los primeros del catálogo. */
  readonly resultados = computed(() => {
    const q = normalizar(this.busqueda());
    const todos = this.estandares();
    const lista = q
      ? todos.filter((e) => normalizar(e.codigo).includes(q) || normalizar(e.nombre).includes(q))
      : todos;
    return lista.slice(0, MAX_RESULTADOS);
  });
  /** Cuántas coincidencias quedaron fuera de la lista. */
  readonly ocultos = computed(() => {
    const q = normalizar(this.busqueda());
    const total = q
      ? this.estandares().filter((e) => normalizar(e.codigo).includes(q) || normalizar(e.nombre).includes(q)).length
      : this.estandares().length;
    return Math.max(0, total - MAX_RESULTADOS);
  });

  etiqueta(e: Estandar) { return `${e.codigo} - ${e.nombre}`; }

  escribir(texto: string) {
    this.busqueda.set(texto);
    this.activo.set(0);
    this.listaAbierta.set(true);
    // Lo escrito no cuenta como elección hasta que se elige una opción de la lista.
    this.form.controls.estandar.setValue('');
  }

  elegir(valor: string) {
    this.form.controls.estandar.setValue(valor);
    this.form.controls.estandar.markAsTouched();
    this.busqueda.set(valor);
    this.listaAbierta.set(false);
  }

  /** Flechas para moverse, Enter para elegir, Escape para cerrar. */
  teclaBuscador(ev: KeyboardEvent) {
    const total = this.resultados().length + 1;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); this.listaAbierta.set(true); this.activo.update((i) => (i + 1) % total); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); this.listaAbierta.set(true); this.activo.update((i) => (i - 1 + total) % total); }
    else if (ev.key === 'Enter' && this.listaAbierta()) {
      ev.preventDefault();
      const i = this.activo();
      this.elegir(i === 0 ? this.sinEstandar : this.etiqueta(this.resultados()[i - 1]));
    } else if (ev.key === 'Escape') { this.listaAbierta.set(false); }
  }

  /** Al salir del buscador se cierra la lista (con margen para que el clic en una opción alcance a llegar). */
  salirBuscador() {
    setTimeout(() => {
      this.listaAbierta.set(false);
      this.form.controls.estandar.markAsTouched();
      // Si escribió algo pero no eligió, el buscador vuelve a mostrar la elección vigente.
      this.busqueda.set(this.form.controls.estandar.value ?? '');
    }, 150);
  }

  open = signal(false);
  sending = signal(false);
  sent = signal(false);
  error = signal('');

  form = this.fb.group({
    nombre: ['', [conTexto, Validators.maxLength(150)]],
    // Validators.email acepta "a@b"; el servidor exige dominio con punto.
    correo: ['', [Validators.required, Validators.email, Validators.pattern(/^\s*[^\s@]+@[^\s@]+\.[^\s@]{2,}\s*$/)]],
    // Solo dígitos: 10 números (celular o fijo de México). Opcional.
    telefono: ['', Validators.pattern(/^\d{10}$/)],
    // Opcional: personas que cotizan por su cuenta no siempre vienen de una institución.
    organizacion: ['', Validators.maxLength(200)],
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

  /** Deja en el teléfono solo números (también al pegar), máximo 10. */
  soloDigitos(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const limpio = input.value.replace(/\D/g, '').slice(0, 10);
    if (limpio !== input.value) input.value = limpio;
    this.form.controls.telefono.setValue(limpio);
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
        organizacion: v.organizacion?.trim() || undefined,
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
