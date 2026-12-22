import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CertificatesService, CertificateRequest, TramiteEstado } from '../../../core/services/certificates.service';
import { WorkspaceContext } from '../workspace-context';
import { ConfirmDialogService } from '../../confirm-dialog/confirm-dialog.service';

/** Pasos del certificado oficial, en orden. No dependen de fechas ni plazos. */
const TRAMITE_PASOS: { estado: TramiteEstado; label: string }[] = [
  { estado: 'pendiente', label: 'Trámite iniciado' },
  { estado: 'enviado_ece', label: 'Enviado a la ECE/OC' },
  { estado: 'solicitado_conocer', label: 'Solicitado a CONOCER' },
  { estado: 'expedido', label: 'Certificado expedido' },
  { estado: 'entregado', label: 'Certificado entregado' },
];

/** Etapa 8 "Trámite de certificado": preferencias de entrega y avance del trámite. */
@Component({
  selector: 'app-etapa-tramite',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './etapa-tramite.component.html',
  styleUrls: ['../pw-comun.css', './etapa-tramite.component.css'],
})
export class EtapaTramiteComponent {
  protected readonly ctx = inject(WorkspaceContext);
  private readonly certificatesSvc = inject(CertificatesService);
  private readonly confirmSvc = inject(ConfirmDialogService);

  readonly tramitePasos = TRAMITE_PASOS;
  tramitePasoIndex = computed(() => TRAMITE_PASOS.findIndex(p => p.estado === (this.ctx.tramite()?.tramite_estado ?? 'pendiente')));
  tramiteSiguiente = computed(() => {
    const t = this.ctx.tramite();
    if (t?.status !== 'aprobada') return null;
    return TRAMITE_PASOS[this.tramitePasoIndex() + 1] ?? null;
  });

  entregaModalidad = signal(''); entregaConFoto = signal(true);
  tramiteFolio = signal(''); tramiteFecha = signal('');

  constructor() {
    // Cada vez que el expediente recarga el trámite, los campos toman lo guardado.
    effect(() => {
      const t = this.ctx.tramite();
      untracked(() => {
        this.entregaModalidad.set(t?.modalidad_entrega ?? '');
        this.entregaConFoto.set(t?.con_foto ?? true);
        this.tramiteFolio.set(t?.folio_oficial ?? '');
      });
    });
  }

  async doSavePreferencias(req: CertificateRequest) {
    if (!this.entregaModalidad()) { this.ctx.feedback.set('Elige la modalidad de entrega.'); return; }
    await this.ctx.run(() => this.certificatesSvc.setPreferences(req.id, this.entregaModalidad(), this.entregaConFoto()), '✅ Preferencias de entrega guardadas.');
  }

  async doAdvanceTramite(req: CertificateRequest, estado: TramiteEstado) {
    await this.ctx.run(() => this.certificatesSvc.updateTramite(req.id, {
      estado,
      folio_oficial: estado === 'expedido' ? this.tramiteFolio() || undefined : undefined,
      fecha_expedicion: estado === 'expedido' ? this.tramiteFecha() || undefined : undefined,
      fecha_entrega: estado === 'entregado' ? this.tramiteFecha() || undefined : undefined,
    }), '✅ Trámite actualizado.');
    this.tramiteFecha.set('');
  }

  async doCorregirFolio(req: CertificateRequest) {
    const folio = await this.confirmSvc.pedirTexto({
      title: 'Corregir folio CONOCER', message: 'Escribe el folio tal como aparece en el certificado emitido por CONOCER.',
      valorInicial: req.folio_oficial ?? '', requerido: true, confirmText: 'Continuar',
    });
    if (!folio) return;
    // Misma regla que el backend (FOLIO_CONOCER); aquí solo para avisar antes de pedir el motivo.
    if (!/^(?=(?:\D*\d){4})[A-Z0-9][A-Z0-9/-]{5,39}$/.test(folio.trim().toUpperCase())) {
      this.ctx.feedback.set('El folio CONOCER no es válido: usa de 6 a 40 letras, números, guiones o diagonales, con al menos 4 dígitos.'); return;
    }
    const motivo = await this.confirmSvc.pedirTexto({
      title: 'Motivo de la corrección', message: `Folio nuevo: ${folio.trim().toUpperCase()}. ¿Por qué se corrige? Queda en la bitácora.`,
      requerido: true, confirmText: 'Corregir folio',
    });
    if (!motivo) return;
    await this.ctx.run(() => this.certificatesSvc.corregirFolio(req.id, folio, motivo), '✅ Folio CONOCER corregido.');
  }

  async doCreateCertRequest() {
    this.ctx.busy.set(true);
    const res = await this.certificatesSvc.createRequest(this.ctx.processId());
    this.ctx.busy.set(false);
    if (res.ok) {
      this.ctx.feedback.set('✅ Trámite de certificado iniciado.');
      this.ctx.certRequests.set(await this.certificatesSvc.listRequests(this.ctx.processId()));
      await this.ctx.load();
    } else {
      this.ctx.feedback.set(res.error ?? 'No se pudo iniciar el trámite.');
    }
  }

  async doReviewCertRequest(req: CertificateRequest, approve: boolean) {
    let notes: string | undefined;
    if (approve) {
      // QA-0115: la modalidad elegida se guarda al aprobar; antes se perdía si no se pulsaba "Guardar preferencias".
      if (!this.entregaModalidad()) { this.ctx.feedback.set('Elige la modalidad de entrega antes de enviar a la ECE/OC.'); return; }
      if (this.entregaModalidad() !== req.modalidad_entrega || this.entregaConFoto() !== req.con_foto) {
        const pref = await this.certificatesSvc.setPreferences(req.id, this.entregaModalidad(), this.entregaConFoto());
        if (!pref.ok) { this.ctx.feedback.set(pref.error ?? 'No se pudieron guardar las preferencias de entrega.'); return; }
      }
    } else {
      const motivo = await this.confirmSvc.pedirTexto({
        title: 'Rechazar trámite', message: '¿Por qué se rechaza? El motivo queda en el expediente.', requerido: true, confirmText: 'Rechazar',
      });
      if (!motivo) return;
      notes = motivo;
    }
    this.ctx.busy.set(true);
    const res = await this.certificatesSvc.reviewRequest(req.id, approve, notes);
    this.ctx.busy.set(false);
    if (res.ok) {
      this.ctx.feedback.set(approve ? '✅ Trámite enviado a la ECE/OC.' : 'Trámite rechazado.');
      this.ctx.certRequests.set(await this.certificatesSvc.listRequests(this.ctx.processId()));
      await this.ctx.load();
    } else {
      this.ctx.feedback.set(res.error ?? 'No se pudo revisar el trámite.');
    }
  }
}
