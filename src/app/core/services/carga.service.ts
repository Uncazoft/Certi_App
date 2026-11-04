import { Injectable, computed, signal } from '@angular/core';

export type TipoEscritura = 'guardar' | 'subir';

/**
 * Cuenta lo que la app está esperando del backend. Lo alimentan el
 * interceptor de HTTP (`cargaInterceptor`) y los cambios de página; lo pinta
 * `<app-carga-global>`. Las lecturas solo muestran la barra superior; las
 * escrituras además bloquean clics para evitar envíos dobles.
 */
@Injectable({ providedIn: 'root' })
export class CargaService {
  private readonly lecturas = signal(0);
  private readonly escrituras = signal(0);
  private readonly subidas = signal(0);
  private readonly navegaciones = signal(0);

  /** Hay algo pendiente: petición o cambio de página. */
  readonly activo = computed(() => this.lecturas() + this.escrituras() + this.navegaciones() > 0);
  /** Se está guardando o subiendo algo: conviene bloquear clics. */
  readonly escribiendo = computed(() => this.escrituras() > 0);
  readonly subiendo = computed(() => this.subidas() > 0);

  /** Marca el inicio de una petición; devuelve la función que la da por terminada. */
  empezar(tipo: 'leer' | TipoEscritura): () => void {
    const contador = tipo === 'leer' ? this.lecturas : this.escrituras;
    contador.update(n => n + 1);
    if (tipo === 'subir') this.subidas.update(n => n + 1);
    let hecho = false;
    return () => {
      if (hecho) return;
      hecho = true;
      contador.update(n => Math.max(0, n - 1));
      if (tipo === 'subir') this.subidas.update(n => Math.max(0, n - 1));
    };
  }

  empezarNavegacion() { this.navegaciones.update(n => n + 1); }
  terminarNavegacion() { this.navegaciones.update(n => Math.max(0, n - 1)); }
}
