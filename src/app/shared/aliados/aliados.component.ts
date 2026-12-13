import { Component, input } from '@angular/core';

/** Logos de la acreditación (red Conocer) y del aliado (UNIPOLI), sobre fondo blanco para que se lean en cualquier fondo. */
@Component({
  selector: 'app-aliados',
  standalone: true,
  template: `
    <div class="al" role="group" [attr.aria-label]="titulo()">
      <span class="al-tit">{{ titulo() }}</span>
      <div class="al-logos">
        <img src="/marca/red-conocer.png" alt="red Conocer de prestadores de servicio, Centro de Evaluación" width="203" height="120">
        <img src="/marca/unipoli.png" alt="UNIPOLI, Universidad Politécnica de Durango" width="394" height="120">
      </div>
    </div>
  `,
  styles: [`
    .al { display: flex; flex-direction: column; gap: .6rem; }
    .al-tit { font-size: var(--fs-caption, .75rem); letter-spacing: .04em; color: rgba(255, 255, 255, .6); }
    .al-logos { display: flex; flex-wrap: wrap; gap: .6rem; }
    .al-logos img { height: 52px; width: auto; background: #fff; border-radius: 10px; padding: 6px 10px; }
  `],
})
export class AliadosComponent {
  readonly titulo = input('Centro de Evaluación de la red Conocer · En alianza con UNIPOLI');
}
