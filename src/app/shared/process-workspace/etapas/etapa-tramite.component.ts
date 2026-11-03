import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CertificatesService, CertificateRequest, TramiteEstado } from '../../../core/services/certificates.service';
import { WorkspaceContext } from '../workspace-context';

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
    this.ctx.busy.set(true);
    const res = await this.certificatesSvc.reviewRequest(req.id, approve);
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
