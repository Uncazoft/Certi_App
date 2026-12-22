import {
  Component, DestroyRef, inject, signal, OnInit,
  ElementRef, ViewChild, OnDestroy, output, input,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators, FormGroup } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { BorradoresService, EnlaceBorrador, borradorDeFormulario } from '../../core/services/borradores.service';
import { AvisoBorradorComponent } from '../../shared/aviso-borrador/aviso-borrador.component';
import { FichaRegistroService } from '../../core/services/ficha-registro.service';
import { Estandar } from '../../core/services/estandares.service';
import { parseCurp, MEXICAN_STATES } from '../../core/utils/curp.util';
import { UbicacionesService, ResultadoCodigoPostal, entidadDelCatalogo } from '../../core/services/ubicaciones.service';
import { Subscription, distinctUntilChanged, filter, map, switchMap, tap } from 'rxjs';
import { AbstractControl, ValidationErrors } from '@angular/forms';

// Una CURP con letra en la posición 17 y año alto autocompleta fechas como 2090.
function fechaPasada(c: AbstractControl): ValidationErrors | null {
  const v = String(c.value ?? '');
  if (!v) return null;
  const hoy = new Date().toISOString().slice(0, 10);
  return v > hoy || v < '1900-01-01' ? { fechaInvalida: true } : null;
}

const TIPOS_DISCAPACIDAD = ['discapacidadMotriz', 'discapacidadVisual', 'discapacidadAuditiva',
  'discapacidadLenguaje', 'discapacidadIntelectual', 'discapacidadOtras'];

// "Sí" en certificaciones o discapacidad exige decir cuáles.
function condicionalesCompletos(g: AbstractControl): ValidationErrors | null {
  const v = g.value ?? {};
  const errores: ValidationErrors = {};
  if (v.cuentaCertificacion === 'Sí' && !String(v.cualesCertificaciones ?? '').trim()) errores['faltaCertificaciones'] = true;
  if (v.tieneDiscapacidad === 'Sí' && !TIPOS_DISCAPACIDAD.some(k => v[k])) errores['faltaTipoDiscapacidad'] = true;
  return Object.keys(errores).length ? errores : null;
}

/**
 * Ficha de Registro del candidato para UN estándar de competencia en
 * particular. El candidato puede llenar varias de estas fichas — una por
 * cada certificación que quiera tramitar — eligiendo el estándar antes de
 * abrir este formulario (ver MisFichasComponent + EstandarPickerComponent).
 * Se guarda en `fichas_registro` vía FichaRegistroService.create().
 */
@Component({
  selector: 'app-ficha-registro-page',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, AvisoBorradorComponent],
  templateUrl: './ficha-registro-page.component.html',
  styleUrl: './ficha-registro-page.component.css',
})
export class FichaRegistroPageComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly fichaSvc = inject(FichaRegistroService);
  private readonly ubicacionesSvc = inject(UbicacionesService);

  /** Estándar de competencia para el que se está llenando esta ficha. */
  estandar = input.required<Estandar>();

  /**
   * Datos de una ficha anterior del candidato (si ya tiene alguna), para
   * precargar este formulario y evitar que capture todo de nuevo. Se aplican
   * todos los campos excepto la firma, que siempre se vuelve a dibujar a mano.
   */
  datosPrevios = input<Record<string, any> | null>(null);

  /** Emite cuando el formulario fue guardado con éxito */
  saved = output<void>();

  // ─── State ───────────────────────────────────────────────────────────────
  loading = signal(false);
  toast = signal('');
  toastType = signal<'success' | 'error' | 'info'>('info');
  submitted = signal(false);

  // ─── Canvas de firma ────────────────────────────────────────────────────
  @ViewChild('sigCanvas') sigCanvas!: ElementRef<HTMLCanvasElement>;
  private ctx: CanvasRenderingContext2D | null = null;
  private drawing = false;
  firmaBase64 = signal<string | null>(null);
  canvasReady = signal(false);

  // ─── Si/No options ───────────────────────────────────────────────────────
  readonly siNoOpts = [
    { value: 'Sí', label: 'Sí' },
    { value: 'No', label: 'No' },
  ];

  // ─── Domicilio: estados + "Otro" con texto libre ──────────────────────────
  readonly estadosList = MEXICAN_STATES;
  entidadOtroSelected = signal(false);

  // ─── Autollenado por código postal ────────────────────────────────────────
  cpStatus = signal<{ texto: string; tipo: 'info' | 'ok' | 'error' } | null>(null);
  colonias = signal<string[]>([]);
  /** Lo último que llenó el sistema: solo eso se limpia, nunca lo escrito a mano. */
  private autollenado: { ciudad?: string; entidad?: string } = {};
  private cpSub?: Subscription;

  // ─── Estudios: solo el nivel (no institución) ─────────────────────────────
  readonly nivelesEstudio = [
    'Primaria',
    'Secundaria',
    'Preparatoria / Bachillerato',
    'Técnico Superior',
    'Licenciatura',
    'Maestría',
    'Doctorado',
  ];

  // ─── Formulario ─────────────────────────────────────────────────────────
  form!: FormGroup;
  /** Lo escrito se guarda en el dispositivo hasta enviar (sin firma ni aceptación de términos). */
  borrador?: EnlaceBorrador;
  private readonly borradores = inject(BorradoresService);
  private readonly destroyRef = inject(DestroyRef);

  // ─── Secciones colapsables ───────────────────────────────────────────────
  sections = signal({
    personales: true,
    domicilio: false,
    contacto: false,
    complementaria: false,
    renap: false,
    terminos: false,
    firma: false,
  });

  // ─── Lifecycle ───────────────────────────────────────────────────────────
  ngOnInit() {
    const user = this.auth.currentUser();
    this.buildForm(user?.full_name ?? '', user?.email ?? '', user?.phone ?? '');
    this.applyDatosPrevios();
    this.watchCurpAutofill();
    this.watchCpAutofill();
    this.borrador = borradorDeFormulario(this.borradores, this.form, ['firma', 'terminosAceptados'], this.destroyRef);
    void this.borrador.iniciar(`ficha-registro:${this.estandar().id}`).then(() => {
      const entidad = this.form.get('entidadFederativa')?.value;
      if (entidad && !this.estadosList.includes(entidad)) this.entidadOtroSelected.set(true);
    });
  }

  /**
   * Precarga el formulario con los datos de una ficha anterior del
   * candidato (todo excepto firma y aceptación de términos, que debe
   * otorgarse explícitamente para cada ficha nueva).
   */
  private applyDatosPrevios() {
    const datos = this.datosPrevios();
    if (!datos) return;
    const { firma, terminosAceptados, ...rest } = datos;
    this.form.patchValue(rest);

    // Sincroniza el select "Entidad Federativa" cuando el valor precargado
    // no está en la lista de estados (se guardó con la opción "Otro").
    const entidad = rest['entidadFederativa'];
    if (entidad && !this.estadosList.includes(entidad)) {
      this.entidadOtroSelected.set(true);
    }
  }

  /**
   * Al escribir una CURP válida (18 caracteres, formato correcto), la CURP es
   * la fuente de verdad para fecha de nacimiento, estado de nacimiento
   * (lugarNacimiento — de la ficha solo interesa el estado, no la ciudad),
   * género y nacionalidad: estos 4 campos se sobrescriben SIEMPRE que la CURP
   * cambie a un valor completo y válido (sin importar si el candidato ya
   * había escrito algo distinto a mano), porque una CURP válida no admite
   * ambigüedad en estos datos. Mientras la CURP esté incompleta o sea
   * inválida no se toca nada, para no borrar lo que el candidato ya llenó.
   */
  private watchCurpAutofill() {
    this.form.get('curp')?.valueChanges.subscribe((value: string) => {
      const parsed = parseCurp(value ?? '');
      if (!parsed) return;

      const fechaCtrl = this.form.get('fechaNacimiento');
      if (parsed.birthDate) {
        fechaCtrl?.setValue(parsed.birthDate);
      }

      const lugarCtrl = this.form.get('lugarNacimiento');
      if (parsed.birthStateName) {
        lugarCtrl?.setValue(parsed.birthStateName);
      }

      const generoCtrl = this.form.get('genero');
      if (parsed.sex) {
        generoCtrl?.setValue(parsed.sex === 'H' ? 'Hombre' : 'Mujer');
      }

      // La nacionalidad solo se infiere cuando la CURP indica una entidad
      // federativa real de nacimiento; si es "Nacido en el Extranjero" (NE)
      // no se asume nada y se deja lo que el candidato haya puesto.
      const nacionalidadCtrl = this.form.get('nacionalidad');
      if (parsed.birthStateCode && parsed.birthStateCode !== 'NE') {
        nacionalidadCtrl?.setValue('Mexicana');
      }
    });
  }

  /**
   * Al completar los 5 dígitos del C.P. se consultan Sepomex (o el respaldo
   * propio) y se llenan municipio y entidad, con las colonias como sugerencias.
   * switchMap cancela la consulta anterior si el C.P. cambia antes de responder.
   * Un C.P. precargado de una ficha anterior solo trae sugerencias: no cambia nada.
   */
  private watchCpAutofill() {
    const ctrl = this.form.get('cp');
    if (!ctrl) return;
    const precargado = /^\d{5}$/.test(ctrl.value ?? '') ? ctrl.value as string : null;
    this.cpSub = ctrl.valueChanges.pipe(
      map((v: string) => (v ?? '').trim()),
      distinctUntilChanged(),
      tap(cp => {
        if (/^\d{5}$/.test(cp)) { this.cpStatus.set({ texto: 'Buscando el código postal…', tipo: 'info' }); return; }
        this.limpiarAutollenado();
        this.cpStatus.set(null);
      }),
      filter(cp => /^\d{5}$/.test(cp)),
      switchMap(cp => this.ubicacionesSvc.consultarCp(cp)),
    ).subscribe(r => this.aplicarCodigoPostal(r, true));
    if (precargado) this.ubicacionesSvc.consultarCp(precargado).subscribe(r => this.aplicarCodigoPostal(r, false));
  }

  private aplicarCodigoPostal(r: ResultadoCodigoPostal, llenar: boolean) {
    if (r.estado === 'no_existe') {
      this.limpiarAutollenado();
      this.cpStatus.set({ texto: 'Este código postal no existe.', tipo: 'error' });
      return;
    }
    if (r.estado === 'sin_servicio') {
      this.limpiarAutollenado();
      this.cpStatus.set({ texto: 'No pudimos consultar el código postal. Captura los datos manualmente.', tipo: 'error' });
      return;
    }
    const d = r.datos;
    this.colonias.set(d.colonias);
    const lugar = `${d.municipio}, ${d.estado}`;
    this.cpStatus.set(d.fuente === 'sepomex'
      ? { texto: `✓ ${lugar} · elige tu colonia de la lista`, tipo: 'ok' }
      : { texto: `${lugar} (verifica los datos)`, tipo: 'info' });
    if (!llenar) return;

    this.form.get('ciudad')?.setValue(d.municipio);
    const entidad = entidadDelCatalogo(d.estado);
    this.onEntidadSelectChange(entidad ?? 'Otro');
    if (!entidad) this.form.get('entidadFederativa')?.setValue(d.estado);
    this.autollenado = { ciudad: d.municipio, entidad: entidad ?? d.estado };

    // La colonia de otro C.P. ya no aplica; con una sola opción se elige sola.
    const colonia = this.form.get('colonia');
    if (d.colonias.length === 1) colonia?.setValue(d.colonias[0]);
    else if (colonia?.value && !d.colonias.includes(colonia.value)) colonia.setValue('');
  }

  private limpiarAutollenado() {
    this.colonias.set([]);
    const ciudad = this.form.get('ciudad');
    if (this.autollenado.ciudad && ciudad?.value === this.autollenado.ciudad) ciudad.setValue('');
    const entidad = this.form.get('entidadFederativa');
    if (this.autollenado.entidad && entidad?.value === this.autollenado.entidad) {
      entidad.setValue('');
      this.entidadOtroSelected.set(false);
    }
    this.autollenado = {};
  }

  /** Maneja el select de Entidad Federativa del domicilio (con opción "Otro"). */
  onEntidadSelectChange(value: string) {
    if (value === 'Otro') {
      this.entidadOtroSelected.set(true);
      this.form.get('entidadFederativa')?.setValue('');
    } else {
      this.entidadOtroSelected.set(false);
      this.form.get('entidadFederativa')?.setValue(value);
    }
  }

  ngOnDestroy() {
    this.drawing = false;
    this.cpSub?.unsubscribe();
  }

  private buildForm(name: string, email: string, phone: string) {
    this.form = this.fb.group({
      // Datos personales
      nombreCompleto: [name, [Validators.required, Validators.minLength(3)]],
      lugarNacimiento: ['', Validators.required],
      nacionalidad: ['Mexicana', Validators.required],
      curp: ['', [Validators.required, Validators.minLength(18), Validators.maxLength(18),
      Validators.pattern(/^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z\d]\d$/i)]],
      genero: ['', Validators.required],
      fechaNacimiento: ['', [Validators.required, fechaPasada]],
      // Domicilio
      calle: ['', Validators.required],
      numero: ['', Validators.required],
      cp: ['', [Validators.required, Validators.pattern(/^\d{5}$/)]],
      colonia: ['', Validators.required],
      ciudad: ['', Validators.required],
      entidadFederativa: ['', Validators.required],
      // Contacto
      email: [email, [Validators.required, Validators.email]],
      telefono: [phone, [Validators.required, Validators.pattern(/^\d{10}$/)]],
      telefonoCelular: ['', [Validators.pattern(/^\d{10}$/)]],
      // RENAP
      consentimientoRenap: ['', Validators.required],
      // Complementaria
      sabeLeerEscribir: ['', Validators.required],
      cuentaEstudios: ['', Validators.required],
      cualesEstudios: [''],
      tieneDiscapacidad: ['', Validators.required],
      discapacidadMotriz: [false],
      discapacidadVisual: [false],
      discapacidadAuditiva: [false],
      discapacidadLenguaje: [false],
      discapacidadIntelectual: [false],
      discapacidadOtras: [false],
      idiomas: ['Español'],
      trabajaActualmente: ['', Validators.required],
      puestoTrabajo: [''],
      sectorProductivo: [''],
      experienciaLaboral: [''],
      observaciones: [''],
      cuentaCertificacion: ['', Validators.required],
      cualesCertificaciones: [''],
      // Términos y condiciones
      terminosAceptados: [false, Validators.requiredTrue],
    }, { validators: condicionalesCompletos });
  }

  // ─── Secciones ─────────────────────────────────────────────────────────
  toggleSection(key: 'personales' | 'domicilio' | 'contacto' | 'renap' | 'complementaria' | 'terminos' | 'firma') {
    this.sections.update(s => ({ ...s, [key]: !s[key] }));
    // Inicializar canvas si se abre la sección de firma
    if (key === 'firma' && !this.sections()[key]) {
      setTimeout(() => this.initCanvas(), 150);
    }
  }

  openFirmaSection() {
    this.sections.update(s => ({ ...s, firma: true }));
    setTimeout(() => this.initCanvas(), 150);
  }

  // ─── Canvas de firma ────────────────────────────────────────────────────
  initCanvas() {
    const canvas = this.sigCanvas?.nativeElement;
    if (!canvas || this.canvasReady()) return;

    // Ajustar resolución al DPR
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

    // MouseEvent y Touch tienen clientX/clientY; no se usa `instanceof Touch`
    // porque `Touch` no existe en navegadores de escritorio sin pantalla táctil.
    const getPos = (e: MouseEvent | Touch) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    canvas.addEventListener('mousedown', (e) => {
      e.preventDefault(); this.drawing = true;
      const p = getPos(e); this.ctx!.beginPath(); this.ctx!.moveTo(p.x, p.y);
    });
    canvas.addEventListener('mousemove', (e) => {
      if (!this.drawing) return;
      const p = getPos(e); this.ctx!.lineTo(p.x, p.y); this.ctx!.stroke();
    });
    canvas.addEventListener('mouseup', () => { this.drawing = false; this.captureSignature(); });
    canvas.addEventListener('mouseleave', () => { this.drawing = false; });

    canvas.addEventListener('touchstart', (e) => {
      e.preventDefault(); this.drawing = true;
      const p = getPos(e.touches[0]); this.ctx!.beginPath(); this.ctx!.moveTo(p.x, p.y);
    }, { passive: false });
    canvas.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (!this.drawing) return;
      const p = getPos(e.touches[0]); this.ctx!.lineTo(p.x, p.y); this.ctx!.stroke();
    }, { passive: false });
    canvas.addEventListener('touchend', () => { this.drawing = false; this.captureSignature(); });
  }

  captureSignature() {
    const canvas = this.sigCanvas?.nativeElement;
    if (!canvas) return;
    this.firmaBase64.set(canvas.toDataURL('image/png'));
  }

  clearSignature() {
    const canvas = this.sigCanvas?.nativeElement;
    if (!canvas || !this.ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    this.ctx.clearRect(0, 0, rect.width * dpr, rect.height * dpr);
    this.firmaBase64.set(null);
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────
  f(name: string) { return this.form.get(name); }
  invalid(name: string) { return this.f(name)?.invalid && this.f(name)?.touched; }

  // ─── Guardar ─────────────────────────────────────────────────────────────
  async onSubmit() {
    this.form.markAllAsTouched();

    if (this.form.invalid) {
      this.showToast('Completa todos los campos obligatorios antes de continuar.', 'error');
      // Abrir todas las secciones para que el usuario vea los errores
      this.sections.set({
        personales: true,
        domicilio: true,
        contacto: true,
        renap: true,
        complementaria: true,
        terminos: true,
        firma: true,
      });
      return;
    }

    if (!this.firmaBase64()) {
      this.sections.update(s => ({ ...s, firma: true }));
      setTimeout(() => this.initCanvas(), 150);
      this.showToast('Dibuja tu firma antes de enviar.', 'error');
      return;
    }

    this.loading.set(true);
    const formData = { ...this.form.value, firma: this.firmaBase64() };
    const result = await this.fichaSvc.create(this.estandar().id, formData);
    this.loading.set(false);

    if (result.ok) {
      void this.borrador?.enviado();
      this.submitted.set(true);
      this.showToast('¡Ficha de Registro enviada exitosamente!', 'success');
      setTimeout(() => this.saved.emit(), 2000);
    } else {
      const errMsg = (result as { ok: false; error: string }).error;
      this.showToast(errMsg, 'error');
    }
  }

  private showToast(msg: string, type: 'success' | 'error' | 'info' = 'info') {
    this.toast.set(msg);
    this.toastType.set(type);
    setTimeout(() => this.toast.set(''), 4500);
  }

  get user() { return this.auth.currentUser(); }
}
