import { Component, input } from '@angular/core';
import { EnlaceBorrador } from '../../core/services/borradores.service';

/** "Recuperamos lo que escribiste…" con opción de descartarlo. */
@Component({
  selector: 'app-aviso-borrador',
  standalone: true,
  template: `
    @if (enlace().recuperado(); as fecha) {
      <div class="aviso" role="status">
        <span>Recuperamos lo que escribiste el {{ cuando(fecha) }} y no se había enviado.</span>
        <button type="button" (click)="enlace().descartar()">Descartar</button>
      </div>
    }
  `,
  styles: [`
    .aviso { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .75rem; margin: .5rem 0 .75rem;
      padding: .6rem .8rem; border-radius: 8px; background: #fff7e0; border: 1px solid #f0d58a; color: #5c4400; font-size: .9rem; }
    .aviso span { flex: 1 1 14rem; }
    button { background: none; border: 1px solid currentColor; border-radius: 6px; padding: .25rem .7rem; color: inherit; cursor: pointer; font: inherit; }
    button:focus-visible { outline: 2px solid #8a6500; outline-offset: 2px; }
  `],
})
export class AvisoBorradorComponent {
  enlace = input.required<EnlaceBorrador>();
  cuando(iso: string) {
    return new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  }
}
