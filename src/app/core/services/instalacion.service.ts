import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

/** Evento de Chrome/Edge/Android cuando la app se puede instalar (no está en los tipos del DOM). */
interface EventoInstalacion extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** ¿Safari de iPhone/iPad? (los iPad nuevos se presentan como Mac con pantalla táctil). */
export function esDispositivoIOS(ua: string, plataforma: string, toques: number): boolean {
  return /iphone|ipad|ipod/i.test(ua) || (plataforma === 'MacIntel' && toques > 1);
}

/**
 * Instalación de la app (PWA). El navegador avisa una sola vez, al cargar, que
 * la app se puede instalar (beforeinstallprompt): por eso este servicio se crea
 * al arrancar la app (App) y guarda el aviso hasta que el usuario toque
 * "Instalar app". iPhone no tiene ese aviso: ahí se explican los pasos de Safari.
 */
@Injectable({ providedIn: 'root' })
export class InstalacionService {
  private readonly navegador = isPlatformBrowser(inject(PLATFORM_ID));
  private evento: EventoInstalacion | null = null;

  /** El navegador ofrece instalarla (Chrome, Edge, Android). */
  readonly puedeInstalar = signal(false);
  /** Ya se abre como app instalada. */
  readonly instalada = signal(false);
  /** iPhone/iPad: se instala a mano desde Safari. */
  readonly esIOS = signal(false);

  constructor() {
    if (!this.navegador) return;
    const modoApp = typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches;
    this.instalada.set(modoApp || (navigator as { standalone?: boolean }).standalone === true);
    this.esIOS.set(esDispositivoIOS(navigator.userAgent, navigator.platform, navigator.maxTouchPoints));
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); // se ofrece con el botón propio, no con la barra del navegador
      this.evento = e as EventoInstalacion;
      this.puedeInstalar.set(true);
    });
    window.addEventListener('appinstalled', () => {
      this.evento = null;
      this.puedeInstalar.set(false);
      this.instalada.set(true);
    });
  }

  /** Abre la ventana de instalación del navegador. true si el usuario aceptó. */
  async instalar(): Promise<boolean> {
    const e = this.evento;
    if (!e) return false;
    this.evento = null; // el aviso solo se puede usar una vez
    this.puedeInstalar.set(false);
    await e.prompt();
    return (await e.userChoice).outcome === 'accepted';
  }
}
