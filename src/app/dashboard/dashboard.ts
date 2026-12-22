import { Component, inject, signal, computed, effect, viewChild, ElementRef, OnInit, OnDestroy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService, User, UserRole } from '../core/services/auth.service';
import { EstandaresComponent } from './estandares/estandares.component';
import { ParticipantsService, Participant, Enrollment } from '../core/services/participants.service';
import { EnrollmentFormWizardComponent } from './enrollment-form-wizard/enrollment-form-wizard.component';
import { CertificationsService, Certification, CertificationType } from '../core/services/certifications.service';
import { CoursesService, Group } from '../core/services/courses.service';
import { DocumentsService, CandidateDocument } from '../core/services/documents.service';
import { CertificatesService, Certificate } from '../core/services/certificates.service';
import { CertificadosAdminComponent } from './certificados-admin/certificados-admin.component';
import { LandingEditorComponent } from './landing-editor/landing-editor.component';
import { MisFichasComponent } from './mis-fichas/mis-fichas.component';
import { NotificationsBellComponent } from './notifications-bell/notifications-bell.component';
import { FichaRegistroAdminComponent } from './ficha-registro-admin/ficha-registro-admin.component';
import { EstandarPickerComponent } from '../shared/estandar-picker/estandar-picker.component';
import { Estandar } from '../core/services/estandares.service';
import { MiCertificacionComponent } from './mi-certificacion/mi-certificacion.component';
import { CertificacionEvaluadorComponent } from './mi-certificacion/certificacion-evaluador.component';
import { MisDocumentosComponent } from './mis-documentos/mis-documentos.component';
import { ModoCandidatoService } from '../core/services/modo-candidato.service';
import { GruposAdminComponent } from './grupos-admin/grupos-admin.component';
import { EvaluadorProcesosComponent } from './evaluador-procesos/evaluador-procesos.component';
import { BandejaEvidenciasComponent } from './bandeja-evidencias/bandeja-evidencias.component';
import { EvaluacionPresencialComponent } from './evaluacion-presencial/evaluacion-presencial.component';
import { CalendarioComponent } from './calendario/calendario.component';
import { CapacitacionAdminComponent } from './capacitacion-admin/capacitacion-admin.component';
import { MisCursosComponent } from './mis-cursos/mis-cursos.component';
import { DictamenBandejaComponent } from './dictamen-bandeja/dictamen-bandeja.component';
import { EvaluadorDocumentosComponent } from './evaluador-documentos/evaluador-documentos.component';
import { ReportesComponent } from './reportes/reportes.component';
import { ConfirmDialogService } from '../shared/confirm-dialog/confirm-dialog.service';
import { FaceAnalysisService, FaceCheckResult } from '../core/services/face-analysis.service';
import { UserDetailModalComponent } from './user-detail-modal/user-detail-modal.component';
import { PendingEstandarService } from '../core/services/pending-estandar.service';

import { acceptDe, ayudaDe, validarArchivo } from '../core/utils/politica-archivos';
import { PanelLayoutService } from '../core/services/panel-layout.service';
import { InicioComponent } from './inicio/inicio.component';
import { CerrarSesionesComponent } from '../shared/cerrar-sesiones/cerrar-sesiones.component';
import { SistemaComponent } from './sistema/sistema.component';
import { QUITADAS_SUPER, SUB_SISTEMA, SubSistema } from './menu-super';
import { CURSOS_HABILITADOS, pestanaOculta } from './modulos-ocultos';
import { ConfiguracionService } from '../core/services/configuracion.service';
import { DestinoInicio } from './inicio/inicio-candidato.component';
import { InstalarAppComponent } from '../shared/instalar-app/instalar-app.component';
import { PaginadorComponent, paginar } from '../shared/paginador/paginador.component';
import { AvisoDocumentosComponent } from '../shared/aviso-documentos/aviso-documentos.component';
@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [PaginadorComponent, InstalarAppComponent, AvisoDocumentosComponent, 
    InicioComponent,
    SistemaComponent,
    CerrarSesionesComponent,
    CertificadosAdminComponent,
    RouterLink,
    DatePipe,
    EstandaresComponent,
    EnrollmentFormWizardComponent,
    LandingEditorComponent,
    MisFichasComponent,
    NotificationsBellComponent,
    FichaRegistroAdminComponent,
    EstandarPickerComponent,
    MiCertificacionComponent,
    CertificacionEvaluadorComponent,
    MisDocumentosComponent,
    GruposAdminComponent,
    EvaluadorProcesosComponent,
    BandejaEvidenciasComponent,
    EvaluacionPresencialComponent,
    CalendarioComponent,
    CapacitacionAdminComponent,
    MisCursosComponent,
    DictamenBandejaComponent,
    EvaluadorDocumentosComponent,
    ReportesComponent,
    UserDetailModalComponent,
  ],
  templateUrl: './dashboard.html',
  styleUrls: [
    './dashboard.css',
    './estilos/dashboard.01-perfil.css',
    './estilos/dashboard.02-vistas.css',
    './estilos/dashboard.03-responsive.css',
    './estilos/dashboard.04-avisos-y-modales.css',
  ]
})
export class DashboardComponent implements OnInit, OnDestroy {
  private readonly dialogo = inject(ConfirmDialogService);
  readonly pagUsuarios = paginar(() => this.filteredUsers());
  protected readonly acceptDe = acceptDe;
  protected readonly ayudaDe = ayudaDe;
  auth = inject(AuthService);
  /** Con un expediente abierto el menú se oculta (ver PanelLayoutService). */
  readonly panel = inject(PanelLayoutService);
  /** Modo mantenimiento: la administración ve un aviso mientras esté activo. */
  readonly config = inject(ConfiguracionService);
  private readonly partSvc = inject(ParticipantsService);
  private readonly certSvc = inject(CertificationsService);
  private readonly coursesSvc = inject(CoursesService);
  private readonly docsSvc = inject(DocumentsService);
  private readonly certificatesSvc = inject(CertificatesService);
  pdfCertificadoUrl = (folio: string) => this.certificatesSvc.pdfUrl(folio);
  private readonly confirmSvc = inject(ConfirmDialogService);
  private readonly pendingEstandarSvc = inject(PendingEstandarService);

  /** Estándar elegido en el catálogo público antes de iniciar sesión — abre su Ficha de Registro. */
  pendingEstandarId = signal<string | null>(null);
  private readonly faceAnalysis = inject(FaceAnalysisService);

  activeTab = signal('inicio');
  /** El evaluador en "Mi certificación" actúa como candidato (también se certifica). */
  private readonly modoCandidato = inject(ModoCandidatoService);
  private readonly _modoCandidato = effect(() =>
    this.modoCandidato.activo.set(this.role === 'EVALUADOR' && this.activeTab() === 'mi-certificacion'));
  /** Sección abierta dentro de "Sistema" (Super Admin). */
  subSistema = signal<SubSistema>('estado');
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  highlightFichaId = signal<string | null>(null);
  /** Usuario abierto en el modal de detalle (foto + documentos), desde la tabla de Usuarios o una notificación. */
  selectedUserForDetail = signal<User | null>(null);
  allUsers = signal<User[]>([]);
  /** Mensaje de error si la última carga de usuarios falló (null = sin error). */
  usersLoadError = signal<string | null>(null);
  actionSuccess = signal('');
  /** Error al agregar una certificación; se muestra dentro del modal (antes el 409 se perdía). */
  certError = signal('');
  mobileMenuOpen = signal(false);

  myParticipantRecord = signal<Participant | null>(null);
  myEnrollments = signal<Enrollment[]>([]);
  showMyWizard = signal(false);
  loadingParticipant = signal(true);
  wizardInitialStep = signal<1 | 2>(1);
  selectedMyEnrollment = signal<Enrollment | null>(null);

  // ─── Cursos disponibles (autoservicio del candidato) ─────────────────────
  availableGroups = signal<Group[]>([]);
  requestingEnrollment = signal(false);

  availableGroupsFiltered = computed(() => {
    const enrolledIds = new Set(this.myEnrollments().map(e => e.group_id));
    return this.availableGroups().filter(g =>
      !enrolledIds.has(g.id) && g.status !== 'cancelado' && g.status !== 'finalizado'
    );
  });

  // ─── Mis documentos (candidato) ───────────────────────────────────────────
  myDocuments = signal<CandidateDocument[]>([]);

  // ─── Mis certificados (candidato) ─────────────────────────────────────────
  myCertificates = signal<Certificate[]>([]);

  // ─── Certificaciones de evaluadores ───────────────────────────────────────
  showCertModal = signal(false);
  managingEvaluator = signal<User | null>(null);
  evaluatorCerts = signal<Certification[]>([]);
  loadingCerts = signal(false);

  newCertType = signal<CertificationType>('EVALUATOR_CREDENTIAL');
  newCertCode = signal('');
  newCertName = signal('');
  newCertExpires = signal('');
  newCertEstandar = signal<Estandar | null>(null);
  showEstandarPicker = signal(false);

  hasEvaluatorCredential = computed(() =>
    this.evaluatorCerts().some(c => c.type === 'EVALUATOR_CREDENTIAL' && c.status === 'vigente')
  );

  // ─── Eliminar usuario (Super Admin) ───────────────────────────────────────
  showDeleteUserModal = signal(false);
  deletingUser = signal<User | null>(null);
  deleteUserPassword = signal('');
  /** Motivo de la eliminación (acompaña la solicitud de doble aprobación y la auditoría). */
  deleteUserMotivo = signal('');
  /** Usuario al que se le van a cerrar las sesiones (abre el diálogo). */
  cerrarSesionesDe = signal<User | null>(null);
  deleteUserLoading = signal(false);
  deleteUserError = signal('');

  // ─── Modal vista previa PDF ───────────────────────────────────────────────
  showPdfModal = signal(false);
  pdfModalUrl = signal<string | null>(null);
  pdfModalLoading = signal(false);
  pdfModalUser = signal<User | null>(null);
  pdfModalData = signal<Record<string, any> | null>(null);

  // ─── Tarjetas de perfil (acordeón) ───────────────────────────────────────
  activeProfileCard = signal<string | null>(null);
  /** Cursos ocultos hasta que estén listos (ver modulos-ocultos.ts). */
  readonly cursosHabilitados = CURSOS_HABILITADOS;

  toggleProfileCard(card: string): void {
    this.activeProfileCard.update(current => current === card ? null : card);
  }

  // ─── Foto de perfil (archivo o cámara) ────────────────────────────────────
  avatarBusy = signal(false);
  avatarFeedback = signal('');
  avatarFeedbackIsError = signal(false);

  // Resultado del análisis automático de la foto (MediaPipe, en el propio
  // navegador) — se muestra como checklist antes de permitir la subida.
  faceCheckBusy = signal(false);
  faceCheckResult = signal<FaceCheckResult | null>(null);

  showCameraModal = signal(false);
  cameraReady = signal(false);
  cameraError = signal('');
  capturedPhoto = signal<string | null>(null);
  private cameraStream: MediaStream | null = null;
  private capturedBlob: Blob | null = null;

  cameraVideoRef = viewChild<ElementRef<HTMLVideoElement>>('cameraVideo');
  cameraCanvasRef = viewChild<ElementRef<HTMLCanvasElement>>('cameraCanvas');

  async onAvatarFileSelected(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    input.value = ''; // permite volver a elegir el mismo archivo después
    if (!file) return;
    await this.uploadAvatarFile(file);
  }

  private async uploadAvatarFile(file: File) {
    const motivo = validarArchivo(file, 'fotoPerfil');
    if (motivo) {
      this.avatarFeedback.set(motivo);
      this.avatarFeedbackIsError.set(true);
      this.faceCheckResult.set(null);
      return;
    }

    // Análisis automático (en el navegador) antes de subir: evita que se
    // cuelen fotos que claramente no son un rostro (capturas de
    // videojuegos, memes, paisajes, etc.) o que tengan problemas obvios de
    // encuadre. No sustituye la revisión humana — solo filtra lo evidente.
    this.faceCheckBusy.set(true);
    this.avatarFeedback.set('');
    let check: FaceCheckResult | null = null;
    try {
      check = await this.faceAnalysis.analyzeFile(file);
    } catch {
      // Si el análisis falla (p.ej. sin conexión para descargar el modelo
      // la primera vez), no bloqueamos al usuario — dejamos que el admin
      // revise la foto manualmente como respaldo.
      check = null;
    }
    this.faceCheckBusy.set(false);
    this.faceCheckResult.set(check);

    if (check && !check.resultado.apta) {
      this.avatarFeedback.set('La foto no pasó la verificación automática. Revisa los puntos marcados abajo.');
      this.avatarFeedbackIsError.set(true);
      return;
    }

    this.avatarBusy.set(true);
    const res = await this.auth.uploadAvatar(file, check);
    this.avatarBusy.set(false);
    if (res.ok) {
      this.avatarFeedback.set('✅ Foto de perfil actualizada. Un administrador la revisará en breve.');
      this.avatarFeedbackIsError.set(false);
      this.faceCheckResult.set(null);
      this.closeCamera();
    } else {
      this.avatarFeedback.set(res.error ?? 'No se pudo actualizar la foto.');
      this.avatarFeedbackIsError.set(true);
    }
  }

  async openCamera() {
    this.showCameraModal.set(true);
    this.cameraError.set('');
    this.capturedPhoto.set(null);
    this.capturedBlob = null;
    this.cameraReady.set(false);
    this.faceCheckResult.set(null);
    this.avatarFeedback.set('');
    try {
      this.cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      queueMicrotask(() => {
        const video = this.cameraVideoRef()?.nativeElement;
        if (video) {
          video.srcObject = this.cameraStream;
          video.onloadedmetadata = () => this.cameraReady.set(true);
        }
      });
    } catch {
      this.cameraError.set('No se pudo acceder a la cámara. Verifica los permisos del navegador.');
    }
  }

  closeCamera() {
    this.showCameraModal.set(false);
    this.cameraStream?.getTracks().forEach(t => t.stop());
    this.cameraStream = null;
    this.cameraReady.set(false);
    this.capturedPhoto.set(null);
    this.capturedBlob = null;
    this.faceCheckResult.set(null);
  }

  capturePhoto() {
    const video = this.cameraVideoRef()?.nativeElement;
    const canvas = this.cameraCanvasRef()?.nativeElement;
    if (!video || !canvas) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    // Detiene el stream en vivo en cuanto tenemos la foto (evita dejar la
    // cámara encendida mientras se muestra la previsualización).
    this.cameraStream?.getTracks().forEach(t => t.stop());
    canvas.toBlob(blob => {
      if (!blob) return;
      this.capturedBlob = blob;
      this.capturedPhoto.set(canvas.toDataURL('image/jpeg', 0.92));
    }, 'image/jpeg', 0.92);
  }

  retakePhoto() {
    this.capturedPhoto.set(null);
    this.capturedBlob = null;
    this.faceCheckResult.set(null);
    this.avatarFeedback.set('');
    this.openCamera();
  }

  async confirmCapturedPhoto() {
    if (!this.capturedBlob) return;
    const file = new File([this.capturedBlob], 'foto-perfil.jpg', { type: 'image/jpeg' });
    await this.uploadAvatarFile(file);
  }

  ngOnDestroy() {
    this.modoCandidato.activo.set(false);
    this.cameraStream?.getTracks().forEach(t => t.stop());
  }

  // ─── Cambio de contraseña ─────────────────────────────────────────────────
  changePwdCurrentPassword = signal('');
  changePwdNew = signal('');
  changePwdConfirm = signal('');
  changePwdLoading = signal(false);
  changePwdError = signal('');
  changePwdSuccess = signal('');
  showChangePwdForm = signal(false);
  showCurrentPwd = signal(false);
  showNewPwd = signal(false);
  showConfirmPwd = signal(false);

  // ─── Mis datos (Admin y Super Admin los corrigen desde su perfil) ─────────
  get esAdministracion(): boolean { return this.role === 'ADMIN' || this.role === 'SUPER_ADMIN'; }
  editandoDatos = signal(false);
  datosNombre = signal('');
  datosTelefono = signal('');
  datosInstitucion = signal('');
  datosGuardando = signal(false);
  datosError = signal('');
  datosOk = signal('');

  editarDatos() {
    const u = this.user;
    this.datosNombre.set(u?.full_name ?? '');
    this.datosTelefono.set(u?.phone ?? '');
    this.datosInstitucion.set(u?.institution_name ?? '');
    this.datosError.set('');
    this.datosOk.set('');
    this.editandoDatos.set(true);
  }

  cancelarDatos() {
    this.editandoDatos.set(false);
    this.datosError.set('');
  }

  /** Solo dígitos, como en el resto de la app (máx. 10). */
  soloDigitosTelefono(valor: string, input?: HTMLInputElement) {
    const limpio = valor.replace(/\D/g, '').slice(0, 10);
    if (input && input.value !== limpio) input.value = limpio;
    this.datosTelefono.set(limpio);
  }

  async guardarDatos() {
    const nombre = this.datosNombre().trim().replace(/\s+/g, ' ');
    const telefono = this.datosTelefono().trim();
    const institucion = this.datosInstitucion().trim();
    this.datosError.set('');
    this.datosOk.set('');
    if (nombre.length < 3) { this.datosError.set('Escribe tu nombre completo (al menos 3 caracteres).'); return; }
    if (telefono && telefono.length !== 10) { this.datosError.set('El teléfono debe tener 10 dígitos.'); return; }
    this.datosGuardando.set(true);
    const r = await this.auth.actualizarMisDatos({ full_name: nombre, phone: telefono || null, institution_name: institucion || null });
    this.datosGuardando.set(false);
    if (!r.ok) { this.datosError.set(r.error ?? 'No se pudieron guardar tus datos.'); return; }
    this.editandoDatos.set(false);
    this.datosOk.set('Tus datos se actualizaron.');
  }

  ngOnInit() {
    // Al recargar se vuelve a la pestaña que estaba abierta (?tab= en la URL).
    let tab = this.route.snapshot.queryParamMap.get('tab');
    // Enlaces viejos (?tab=centro-control, configuracion, auditoria) abren su sección dentro de "Sistema".
    if (tab && this.role === 'SUPER_ADMIN' && SUB_SISTEMA[tab]) { this.subSistema.set(SUB_SISTEMA[tab]); tab = 'sistema'; }
    if (tab && this.navItems.some(i => i.id === tab)) this.activeTab.set(tab);

    const pending = this.pendingEstandarSvc.consume();
    if (pending && this.role === 'CANDIDATO') {
      this.pendingEstandarId.set(pending.id);
      this.setTab('ficha-registro');
    }
    // Refrescar perfil al iniciar para tener ficha_registro_submitted_at actualizado
    this.auth.refreshProfile();
    // La lista de usuarios solo la usa la administración (pestaña Usuarios).
    if (this.role === 'ADMIN' || this.role === 'SUPER_ADMIN') {
      this.loadUsers();
      void this.config.cargarPublica();
    }
    this.loadMyEnrollments();
    if (this.role === 'CANDIDATO') {
      this.loadAvailableGroups();
      this.loadMyDocuments();
      this.loadMyCertificates();
    }
  }

  async loadMyEnrollments() {
    const user = this.user;
    // Solo quien se certifica (candidato, o evaluador que también es candidato) tiene expediente propio.
    if (!user?.email || (this.role !== 'CANDIDATO' && this.role !== 'EVALUADOR')) { this.loadingParticipant.set(false); return; }
    this.loadingParticipant.set(true);
    // El backend ya acota la lista a lo que este usuario puede ver; aquí se toma solo su propio registro.
    const parts = await this.partSvc.getParticipants();
    const me = parts.find(p => p.user_id === user.id || p.email === user.email);
    if (me) {
      this.myParticipantRecord.set(me);
      const enrs = await this.partSvc.getEnrollments(undefined, me.id);
      this.myEnrollments.set(enrs);
    }
    this.loadingParticipant.set(false);
  }

  async loadAvailableGroups() {
    this.availableGroups.set(await this.coursesSvc.getGroups());
  }

  async requestEnrollment(groupId: string) {
    this.requestingEnrollment.set(true);
    const result = await this.partSvc.selfEnroll(groupId);
    if (result) {
      this.actionSuccess.set('✅ Solicitud de inscripción enviada. Ya puedes llenar tu carta y tu ficha de registro.');
      setTimeout(() => this.actionSuccess.set(''), 4000);
      await this.loadMyEnrollments();
    } else {
      this.actionSuccess.set('No se pudo completar la inscripción. Intenta de nuevo.');
      setTimeout(() => this.actionSuccess.set(''), 4000);
    }
    this.requestingEnrollment.set(false);
  }

  // ─── Mis documentos ────────────────────────────────────────────────────────
  /** Mensaje de error si la última carga de "mis documentos" falló (null = sin error). */
  myDocumentsLoadError = signal<string | null>(null);

  openMyEvaluatorDocs() {
    this.setTab('perfil');
    this.activeProfileCard.set('documentos');
  }

  async loadMyDocuments() {
    try {
      this.myDocuments.set(await this.docsSvc.list());
      this.myDocumentsLoadError.set(null);
    } catch (err: any) {
      this.myDocuments.set([]);
      this.myDocumentsLoadError.set(err?.message || 'No se pudo cargar tu lista de documentos.');
    }
  }

  // ─── Mis certificados ──────────────────────────────────────────────────────
  async loadMyCertificates() {
    this.myCertificates.set(await this.certificatesSvc.listMine());
  }

  openMyWizard(e: Enrollment) {
    this.selectedMyEnrollment.set(e);
    this.wizardInitialStep.set(1);
    this.showMyWizard.set(true);
  }

  closeMyWizard() {
    this.showMyWizard.set(false);
    this.selectedMyEnrollment.set(null);
  }

  onFichaGuardada() {
    this.pendingEstandarId.set(null);
    this.actionSuccess.set('✅ Ficha de Registro enviada exitosamente.');
    setTimeout(() => this.actionSuccess.set(''), 3000);
  }

  async onMyWizardSaved() {
    this.closeMyWizard();
    this.actionSuccess.set('✅ Formularios de inscripción enviados exitosamente.');
    setTimeout(() => this.actionSuccess.set(''), 4000);
    await this.loadMyEnrollments();
  }

  // ─── Certificaciones de evaluadores ───────────────────────────────────────
  async openCertModal(evaluator: User) {
    this.managingEvaluator.set(evaluator);
    this.newCertType.set('EVALUATOR_CREDENTIAL');
    this.newCertCode.set('');
    this.newCertName.set('');
    this.newCertExpires.set('');
    this.newCertEstandar.set(null);
    this.showEstandarPicker.set(false);
    this.certError.set('');
    this.showCertModal.set(true);
    await this.loadEvaluatorCerts(evaluator.id);
  }

  closeCertModal() {
    this.showCertModal.set(false);
    this.managingEvaluator.set(null);
    this.evaluatorCerts.set([]);
  }

  async loadEvaluatorCerts(userId: string) {
    this.loadingCerts.set(true);
    this.evaluatorCerts.set(await this.certSvc.getByUser(userId));
    this.loadingCerts.set(false);
  }

  onEstandarPicked(e: Estandar) {
    this.newCertEstandar.set(e);
    this.newCertCode.set(e.codigo);
    this.showEstandarPicker.set(false);
  }

  async addCertification() {
    const evaluator = this.managingEvaluator();
    if (!evaluator) return;
    const type = this.newCertType();
    const estandar = this.newCertEstandar();
    this.certError.set('');
    if (type === 'STANDARD' && !estandar) {
      this.certError.set('Selecciona el estándar de competencia (ej: EC0217).');
      return;
    }
    this.loadingCerts.set(true);
    const result = await this.certSvc.create({
      user_id: evaluator.id,
      type,
      estandar_id: type === 'STANDARD' ? estandar!.id : undefined,
      code: type === 'STANDARD' ? estandar!.codigo : undefined,
      name: this.newCertName().trim() || (type === 'STANDARD' ? estandar!.nombre : undefined),
      expires_at: this.newCertExpires() || undefined,
    });
    if (result.ok) {
      this.newCertCode.set('');
      this.newCertName.set('');
      this.newCertExpires.set('');
      this.newCertEstandar.set(null);
      this.showEstandarPicker.set(false);
      await this.loadEvaluatorCerts(evaluator.id);
    } else {
      this.certError.set(result.error);
      this.loadingCerts.set(false);
    }
  }

  async removeCertification(id: string) {
    const ok1 = await this.confirmSvc.ask({
      title: 'Eliminar certificación',
      message: '¿Eliminar esta certificación?',
      detail: 'El evaluador dejará de contar con esta credencial/certificación de inmediato. Esta acción no se puede deshacer.',
    });
    if (!ok1) return;
    const ok = await this.certSvc.remove(id);
    if (ok) {
      const evaluator = this.managingEvaluator();
      if (evaluator) await this.loadEvaluatorCerts(evaluator.id);
    }
  }

  certTypeLabel(type: string): string {
    return type === 'EVALUATOR_CREDENTIAL' ? 'Credencial de evaluador' : 'Estándar';
  }

  toggleMobileMenu() { this.mobileMenuOpen.update(v => !v); }
  closeMobileMenu() { this.mobileMenuOpen.set(false); this.panel.cerrarMenu(); }

  async loadUsers() {
    try {
      const users = await this.auth.getAllUsers();
      this.allUsers.set(users);
      this.usersLoadError.set(null);
    } catch (err: any) {
      this.allUsers.set([]);
      this.usersLoadError.set(err?.message || 'No se pudo cargar la lista de usuarios.');
    }
  }

  get user() { return this.auth.currentUser(); }
  get role() { return this.auth.userRole(); }

  // Filtros por rol (nuevos nombres del esquema)
  candidatos = computed(() => this.allUsers().filter(u => u.role === 'CANDIDATO'));
  evaluadores = computed(() => this.allUsers().filter(u => u.role === 'EVALUADOR'));
  inactivos = computed(() => this.allUsers().filter(u => !u.is_active));

  // ─── Vista unificada "Usuarios": búsqueda + filtro por rol ────────────────
  userSearchQuery = signal('');
  userRoleFilter = signal<UserRole | 'TODOS'>('TODOS');

  // La opción "Super Admin" solo tiene sentido para quien ya es SUPER_ADMIN:
  // un ADMIN nunca recibe cuentas SUPER_ADMIN en `allUsers` (el backend las
  // filtra por completo), así que mostrar el filtro sería confuso.
  userRoleFilterOptions = computed<{ value: UserRole | 'TODOS'; label: string }[]>(() => {
    const base: { value: UserRole | 'TODOS'; label: string }[] = [
      { value: 'TODOS', label: 'Todos los roles' },
      { value: 'CANDIDATO', label: 'Candidato' },
      { value: 'EVALUADOR', label: 'Evaluador' },
      { value: 'ADMIN', label: 'Admin' },
    ];
    if (this.auth.isSuperAdmin()) {
      base.push({ value: 'SUPER_ADMIN', label: 'Super Admin' });
    }
    return base;
  });

  /**
   * Jerarquía de administración: un ADMIN puede VER a otros ADMIN en esta
   * tabla, pero no puede modificarlos de ninguna forma (ni desactivarlos, ni
   * cambiarles el rol, ni sus datos) — no puede "bajar de nivel" a ningún
   * admin. Las cuentas SUPER_ADMIN ni siquiera llegan a `allUsers` para un
   * ADMIN (el backend las filtra), así que no necesitan chequeo aquí.
   */
  isPeerAdminLocked(u: User): boolean {
    return u.role === 'ADMIN' && !this.auth.isSuperAdmin() && u.id !== this.user?.id;
  }

  filteredUsers = computed(() => {
    const query = this.userSearchQuery().trim().toLowerCase();
    const roleFilter = this.userRoleFilter();
    return this.allUsers().filter(u => {
      const matchesRole = roleFilter === 'TODOS' || u.role === roleFilter;
      const matchesQuery = !query
        || u.full_name.toLowerCase().includes(query)
        || u.email.toLowerCase().includes(query);
      return matchesRole && matchesQuery;
    });
  });

  // ─── Gestión de roles ────────────────────────────────────────────────────

  async changeRole(userId: string, role: UserRole) {
    // Dar el rol de super admin es una acción crítica: se pide un motivo (queda en la auditoría).
    let motivo: string | undefined;
    if (role === 'SUPER_ADMIN') {
      motivo = (await this.dialogo.pedirTexto({ title: 'Dar rol de super admin', message: '¿Por qué necesita esta persona el rol de super admin? Queda en la auditoría.', requerido: true, confirmText: 'Continuar' })) ?? undefined;
      if (!motivo) { await this.loadUsers(); return; }
    }
    const r = await this.auth.changeUserRole(userId, role, motivo);
    // Si quedó pendiente o falló, la tabla vuelve a mostrar el rol real.
    await this.loadUsers();
    if (r.ok) {
      this.actionSuccess.set(r.pendiente ? r.message : `Rol cambiado a ${this.getRoleLabel(role)} exitosamente.`);
      setTimeout(() => this.actionSuccess.set(''), r.pendiente ? 6000 : 3000);
    } else if (r.message) {
      this.actionSuccess.set(r.message);
      setTimeout(() => this.actionSuccess.set(''), 5000);
    }
  }

  async toggleActive(userId: string) {
    const ok = await this.auth.toggleUserActive(userId);
    if (ok) await this.loadUsers();
  }

  async updateInstitutionName(userId: string, value: string) {
    const ok = await this.auth.updateUser(userId, { institution_name: value.trim() || null });
    if (ok) await this.loadUsers();
  }

  // ─── Eliminar usuario (solo SUPER_ADMIN) ─────────────────────────────────

  openDeleteUserModal(u: User) {
    this.deletingUser.set(u);
    this.deleteUserPassword.set('');
    this.deleteUserMotivo.set('');
    this.deleteUserError.set('');
    this.showDeleteUserModal.set(true);
  }

  closeDeleteUserModal() {
    if (this.deleteUserLoading()) return;
    this.showDeleteUserModal.set(false);
    this.deletingUser.set(null);
    this.deleteUserPassword.set('');
    this.deleteUserMotivo.set('');
    this.deleteUserError.set('');
  }

  async confirmDeleteUser() {
    const target = this.deletingUser();
    if (!target) return;

    const password = this.deleteUserPassword().trim();
    if (!password) {
      this.deleteUserError.set('Ingresa tu contraseña para confirmar.');
      return;
    }

    this.deleteUserLoading.set(true);
    this.deleteUserError.set('');
    const result = await this.auth.deleteUser(target.id, password, this.deleteUserMotivo().trim() || undefined);
    this.deleteUserLoading.set(false);

    if (result.success) {
      this.showDeleteUserModal.set(false);
      this.deletingUser.set(null);
      this.deleteUserPassword.set('');
    this.deleteUserMotivo.set('');
      this.actionSuccess.set(result.message);
      setTimeout(() => this.actionSuccess.set(''), 4000);
      await this.loadUsers();
    } else {
      this.deleteUserError.set(result.message);
    }
  }

  // ─── Restablecer contraseña (solo SUPER_ADMIN) ───────────────────────────
  // Nota: las contraseñas se guardan como hash (bcrypt) y no se pueden
  // "recuperar" — esto genera una nueva contraseña temporal y cierra la
  // sesión activa del usuario en todos sus dispositivos.

  private generateTempPassword(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    let pwd = '';
    // Aleatorio criptográfico (Math.random no sirve para contraseñas).
    const azar = crypto.getRandomValues(new Uint32Array(12));
    for (const n of azar) pwd += chars[n % chars.length];
    return pwd;
  }

  async resetPassword(userId: string, fullName: string) {
    const confirmed = await this.dialogo.ask({
      title: 'Restablecer contraseña',
      message: `Se generará una nueva contraseña temporal para "${fullName}" y se cerrará su sesión en todos sus dispositivos.`,
      unPaso: true, confirmText: 'Generar contraseña',
    });
    if (!confirmed) return;

    const newPassword = this.generateTempPassword();
    const ok = await this.auth.resetUserPassword(userId, newPassword);
    if (ok) {
      await this.dialogo.avisar({
        title: 'Contraseña temporal',
        message: `Nueva contraseña temporal para ${fullName}. Compártela de forma segura: no se volverá a mostrar.`,
        copiable: newPassword, confirmarCopia: true,
      });
      this.actionSuccess.set(`Contraseña restablecida para ${fullName}.`);
      setTimeout(() => this.actionSuccess.set(''), 3000);
    } else {
      await this.dialogo.avisar({ title: 'No se pudo restablecer', message: 'No se pudo restablecer la contraseña. Intenta de nuevo.', tono: 'error' });
    }
  }

  // ─── Cambio de contraseña propia ─────────────────────────────────────────

  toggleChangePwdForm() {
    this.showChangePwdForm.update(v => !v);
    // Limpiar al cerrar
    if (!this.showChangePwdForm()) {
      this.resetChangePwdForm();
    }
  }

  private resetChangePwdForm() {
    this.changePwdCurrentPassword.set('');
    this.changePwdNew.set('');
    this.changePwdConfirm.set('');
    this.changePwdError.set('');
    this.changePwdSuccess.set('');
    this.showCurrentPwd.set(false);
    this.showNewPwd.set(false);
    this.showConfirmPwd.set(false);
  }

  async submitChangePassword() {
    const current = this.changePwdCurrentPassword().trim();
    const newPwd = this.changePwdNew().trim();
    const confirm = this.changePwdConfirm().trim();

    this.changePwdError.set('');
    this.changePwdSuccess.set('');

    // Validaciones en frontend
    if (!current) {
      this.changePwdError.set('Ingresa tu contraseña actual.');
      return;
    }
    if (newPwd.length < 8) {
      this.changePwdError.set('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (newPwd !== confirm) {
      this.changePwdError.set('La nueva contraseña y su confirmación no coinciden.');
      return;
    }
    if (current === newPwd) {
      this.changePwdError.set('La nueva contraseña debe ser diferente a la actual.');
      return;
    }

    this.changePwdLoading.set(true);
    const result = await this.auth.changeMyPassword(current, newPwd, confirm);
    this.changePwdLoading.set(false);

    if (result.success) {
      this.changePwdSuccess.set('✅ ' + result.message);
      setTimeout(() => {
        this.changePwdSuccess.set('');
        this.showChangePwdForm.set(false);
        this.resetChangePwdForm();
      }, 3500);
    } else {
      this.changePwdError.set(result.message);
    }
  }

  setTab(tab: string) {
    // El calendario está al final del Inicio: los enlaces "Calendario" bajan hasta él.
    // Cursos ocultos: enlaces viejos o notificaciones llevan al Inicio.
    if (pestanaOculta(tab)) tab = 'inicio';
    if (tab === 'calendario') {
      this.setTab('inicio');
      setTimeout(() => document.getElementById('calendario')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      return;
    }
    if (this.role === 'SUPER_ADMIN') {
      if (SUB_SISTEMA[tab]) { this.subSistema.set(SUB_SISTEMA[tab]); tab = 'sistema'; }
      // Lo operativo es del Admin: el Super Admin ya no tiene esas pestañas.
      if (QUITADAS_SUPER.includes(tab)) return;
    }
    this.activeTab.set(tab);
    this.mobileMenuOpen.set(false);
    this.panel.cerrarMenu();
    void this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      // Cambiar de pestaña cierra el expediente abierto: se quita de la URL.
      queryParams: { tab: tab === 'inicio' ? null : tab, exp: null, etapa: null, grupo: null }, queryParamsHandling: 'merge',
    });
  }

  /** "Ver solicitud" desde la campanita de notificaciones — navega a Solicitudes de Ficha y resalta la ficha concreta. */
  onOpenSolicitudFromNotification(fichaId: string | null) {
    this.highlightFichaId.set(fichaId);
    this.setTab('solicitudes');
  }

  /** Aviso de un expediente — lo abre en la pestaña que le corresponde al rol, en su etapa. */
  onOpenExpedienteFromNotification(ev: { process_id: string; etapa: string | null }) {
    const tab = this.role === 'EVALUADOR' ? 'mis-procesos'
      : this.role === 'CANDIDATO' ? 'mi-certificacion'
      : 'solicitudes-certificacion';
    this.irDesdeInicio({ tab, exp: ev.process_id, ...(ev.etapa ? { etapa: ev.etapa } : {}) });
  }

  /** Notificación de foto de perfil — abre el detalle de ese usuario (foto + documentos). */
  async onOpenUsuarioFromNotification(ev: { user_id: string; full_name: string | null }) {
    this.setTab('usuarios');
    await this.openUserDetailById(ev.user_id);
  }

  /** Notificación de documento subido — abre el detalle de ese usuario (foto + documentos). */
  async onOpenParticipantDocsFromNotification(ev: { participant_id: string; full_name: string | null; user_id?: string | null }) {
    this.setTab('usuarios');
    if (ev.user_id) await this.openUserDetailById(ev.user_id);
  }

  /** Abre el modal de detalle de un usuario, buscándolo primero en la lista ya cargada. */
  async openUserDetailById(userId: string) {
    if (!this.allUsers().length) await this.loadUsers();
    let u = this.allUsers().find(x => x.id === userId) ?? null;
    if (!u) {
      // No estaba en la lista cargada (p.ej. quedó desactualizada) — recarga una vez más.
      await this.loadUsers();
      u = this.allUsers().find(x => x.id === userId) ?? null;
    }
    if (u) this.selectedUserForDetail.set(u);
  }

  openUserDetail(u: User) {
    this.selectedUserForDetail.set(u);
  }

  closeUserDetail() {
    this.selectedUserForDetail.set(null);
  }

  /** El modal de detalle validó/rechazó la foto de perfil — recarga la lista y refresca el usuario mostrado. */
  async onUserDetailChanged() {
    const id = this.selectedUserForDetail()?.id;
    await this.loadUsers();
    if (id) this.selectedUserForDetail.set(this.allUsers().find(u => u.id === id) ?? null);
  }

  async logout() { await this.auth.logout(); }

  /**
   * Botón del Inicio: abre la pestaña y, si trae expediente, lo deja abierto en
   * la etapa. La URL se fija antes de cambiar de pestaña porque el componente
   * de esa pestaña lee ?exp= al crearse (ver PanelLayoutService).
   */
  irDesdeInicio(d: DestinoInicio) {
    if (pestanaOculta(d.tab)) { this.setTab('inicio'); return; }
    if (d.ficha) { this.onOpenSolicitudFromNotification(d.ficha); return; }
    if (d.usuario) { this.setTab(d.tab); void this.openUserDetailById(d.usuario); return; }
    if (d.estandar) { this.pendingEstandarId.set(d.estandar); this.setTab(d.tab); return; }
    if (!d.exp) { this.setTab(d.tab); return; }
    this.panel.fijarParams({ tab: d.tab === 'inicio' ? null : d.tab, exp: d.exp, etapa: d.etapa ?? null, grupo: null });
    if (this.activeTab() === d.tab) {
      // Ya estaba en esa pestaña (p. ej. desde la campana): se vuelve a crear
      // para que lea el expediente nuevo de la URL.
      this.activeTab.set('inicio');
      setTimeout(() => this.activeTab.set(d.tab));
    } else {
      this.activeTab.set(d.tab);
    }
    this.mobileMenuOpen.set(false);
    this.panel.cerrarMenu();
  }

  /** Primer nombre del usuario actual */
  firstNombre(): string {
    return this.auth.currentUser()?.full_name?.split(' ')?.[0] ?? '';
  }

  /** Inicial del avatar */
  getInitial(): string {
    return this.auth.currentUser()?.full_name?.charAt(0)?.toUpperCase() ?? '?';
  }

  getRoleLabel(role: string): string {
    const labels: Record<string, string> = {
      SUPER_ADMIN: 'Super Admin',
      ADMIN: 'Admin',
      EVALUADOR: 'Evaluador',
      CANDIDATO: 'Candidato',
    };
    return labels[role] ?? role;
  }

  getRoleBadgeClass(role: string): string {
    const classes: Record<string, string> = {
      SUPER_ADMIN: 'badge-superadmin',
      ADMIN: 'badge-admin',
      EVALUADOR: 'badge-evaluador',
      CANDIDATO: 'badge-candidato',
    };
    return classes[role] ?? 'badge-default';
  }

  /** Título de la sección de navegación según el rol (refuerza en qué panel está el usuario). */
  get panelLabel(): string {
    const labels: Record<string, string> = {
      SUPER_ADMIN: 'Super administración',
      ADMIN: 'Administración',
      EVALUADOR: 'Panel del evaluador',
      CANDIDATO: 'Mi certificación',
    };
    return labels[this.role ?? ''] ?? 'Menú';
  }

  get navItems() {
    return this.menuPorRol().filter(i => !pestanaOculta(i.id));
  }

  private menuPorRol() {
    const role = this.role;
    const base = [{ id: 'inicio', label: 'Inicio' }];

    if (role === 'CANDIDATO') return [...base,
    { id: 'ficha-registro', label: 'Ficha de Registro' },
    { id: 'mi-certificacion', label: 'Mis Grupos' },
    { id: 'mis-cursos', label: 'Mis cursos' },
    { id: 'perfil', label: 'Mi perfil' },
    ];
    if (role === 'EVALUADOR') return [...base,
    { id: 'mis-procesos', label: 'Mis Procesos' },
    { id: 'evidencias', label: 'Evidencias por revisar' },
    { id: 'presencial', label: 'Evaluación presencial' },
    { id: 'mi-certificacion', label: 'Mi certificación' },
    { id: 'perfil', label: 'Mi perfil' },
    ];
    if (role === 'ADMIN') return [...base,
    { id: 'usuarios', label: 'Usuarios' },
    { id: 'estandares', label: 'Estándares' },
    { id: 'solicitudes', label: 'Solicitudes de Ficha' },
    { id: 'solicitudes-certificacion', label: 'Grupos' },
    { id: 'capacitacion', label: 'Capacitación' },
    { id: 'dictamen', label: 'Ratificación de juicios' },
    { id: 'certificados', label: 'Certificados' },
    { id: 'reportes', label: 'Reportes' },
    { id: 'perfil', label: 'Mi perfil' },
    ];
    // Supervisión: lo operativo (fichas, grupos, capacitación, ratificación y certificados) es del Admin.
    if (role === 'SUPER_ADMIN') return [...base,
    { id: 'sistema', label: 'Sistema' },
    { id: 'usuarios', label: 'Todos los usuarios' },
    { id: 'estandares', label: 'Estándares' },
    { id: 'reportes', label: 'Reportes' },
    { id: 'landing', label: 'Landing Page' },
    { id: 'perfil', label: 'Mi perfil' },
    ];
    return base;
  }
}
