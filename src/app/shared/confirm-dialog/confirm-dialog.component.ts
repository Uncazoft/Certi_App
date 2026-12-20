import { Component, effect, inject, signal } from '@angular/core';
import { ConfirmDialogService } from './confirm-dialog.service';

/**
 * Modal global (confirmar, pedir un texto o avisar). Se monta UNA sola vez en
 * el root (app.ts) y reacciona a ConfirmDialogService.state: cualquier
 * componente lo usa inyectando el servicio, en lugar de confirm/prompt/alert.
 */
@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  templateUrl: './confirm-dialog.component.html',
  styleUrl: './confirm-dialog.component.css',
})
export class ConfirmDialogComponent {
  readonly svc = inject(ConfirmDialogService);
  /** El dato del aviso ya se copió (habilita "Ya la guardé"). */
  readonly copiado = signal(false);

  constructor() {
    // Cada aviso nuevo empieza sin copiar.
    effect(() => { this.svc.state(); this.copiado.set(false); });
  }

  async copiar(valor: string) {
    try {
      await navigator.clipboard.writeText(valor);
    } catch {
      // Sin permiso de portapapeles: se copia con una selección temporal.
      const t = document.createElement('textarea');
      t.value = valor; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      document.execCommand('copy');
      t.remove();
    }
    this.copiado.set(true);
  }
}
