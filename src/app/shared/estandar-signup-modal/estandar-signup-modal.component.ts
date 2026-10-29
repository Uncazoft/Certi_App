import { Component, HostListener, inject, input, output } from '@angular/core';
import { Estandar } from '../../core/services/estandares.service';
import { PendingEstandarService } from '../../core/services/pending-estandar.service';

/**
 * Aviso para visitantes sin sesión que eligieron una certificación:
 * ofrece registrarse o iniciar sesión y recuerda el estándar elegido.
 */
@Component({
  selector: 'app-estandar-signup-modal',
  standalone: true,
  templateUrl: './estandar-signup-modal.component.html',
  styleUrl: './estandar-signup-modal.component.css',
})
export class EstandarSignupModalComponent {
  private readonly pendingSvc = inject(PendingEstandarService);

  estandar = input.required<Estandar>();
  closed = output<void>();

  @HostListener('document:keydown.escape')
  close() { this.closed.emit(); }

  goTo(target: 'login' | 'registro') {
    this.pendingSvc.continueTo(target, this.estandar());
  }
}
