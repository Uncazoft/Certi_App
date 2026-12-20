import { Component, computed, inject, signal, OnInit } from '@angular/core';
import { DatePipe } from '@angular/common';
import { CertificatesService, Certificate } from '../../core/services/certificates.service';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { PaginadorComponent, paginar } from '../../shared/paginador/paginador.component';

/** Certificados emitidos (admin / super admin): consulta y revocación. */
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
@Component({
  selector: 'app-certificados-admin',
  standalone: true,
  imports: [PaginadorComponent, DatePipe, EstadoComponent],
  templateUrl: './certificados-admin.component.html',
  styleUrl: './certificados-admin.component.css',
})
export class CertificadosAdminComponent implements OnInit {
  private readonly dialogo = inject(ConfirmDialogService);
  readonly pag = paginar(() => this.filtrados());
  private readonly svc = inject(CertificatesService);

  loading = signal(true);
  loadError = signal('');
  certificados = signal<Certificate[]>([]);

  busqueda = signal('');
  /** Lo que coincide con el buscador (folio, candidato o curso). */
  filtrados = computed(() => {
    const q = this.busqueda().trim().toLowerCase();
    if (!q) return this.certificados();
    return this.certificados().filter((c) => [c.folio, c.participants?.full_name, c.participants?.email, c.courses?.code, c.courses?.name].some((t) => t?.toLowerCase().includes(q)));
  });
  revokingId = signal<string | null>(null);
  aviso = signal<{ texto: string; error: boolean } | null>(null);

  async ngOnInit() { await this.load(); }

  async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      this.certificados.set(await this.svc.list());
    } catch (e: unknown) {
      this.loadError.set(e instanceof Error ? e.message : 'Revisa tu conexión e intenta de nuevo.');
    }
    this.loading.set(false);
  }

  statusLabel(s: Certificate['status']): string {
    return s === 'vigente' ? 'Vigente' : s === 'vencido' ? 'Vencido' : 'Revocado';
  }

  async revocar(cert: Certificate) {
    const reason = await this.dialogo.pedirTexto({ title: 'Revocar certificado', message: `Motivo de revocación del certificado ${cert.folio}.`, requerido: true, confirmText: 'Revocar' });
    if (reason === null) return;
    this.revokingId.set(cert.id);
    const ok = await this.svc.revoke(cert.id, reason || undefined);
    this.revokingId.set(null);
    this.aviso.set(ok
      ? { texto: 'Certificado revocado.', error: false }
      : { texto: 'No se pudo revocar el certificado. Intenta de nuevo.', error: true });
    setTimeout(() => this.aviso.set(null), 4000);
    if (ok) await this.load();
  }
}
