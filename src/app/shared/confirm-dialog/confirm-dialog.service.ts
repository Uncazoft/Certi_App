import { Injectable, signal } from '@angular/core';

export interface ConfirmOptions {
  /** Título del paso 1 (p.ej. "¿Eliminar este curso?"). */
  title: string;
  /** Mensaje del paso 1 — el mismo texto que antes iba en confirm(). */
  message: string;
  /**
   * Mensaje del paso 2 (segunda confirmación). Si no se especifica, se usa
   * una advertencia genérica de "esta acción no se puede deshacer".
   */
  detail?: string;
  /** Texto del botón que ejecuta la acción (paso 2). Por defecto "Eliminar". */
  confirmText?: string;
  cancelText?: string;
  /** Acciones no destructivas (validar, marcar asistencia): una sola confirmación. */
  unPaso?: boolean;
}

/** Pide un texto (motivo, observaciones, nuevo código) en lugar de window.prompt(). */
export interface PedirTextoOptions {
  title: string;
  message: string;
  placeholder?: string;
  valorInicial?: string;
  /** Si es obligatorio, el botón no se habilita con el campo vacío. */
  requerido?: boolean;
  confirmText?: string;
}

/** Aviso con un dato que el usuario debe guardar (p. ej. contraseña temporal), en lugar de alert(). */
export interface AvisoOptions {
  title: string;
  message: string;
  /** Dato para copiar: se muestra destacado y con botón "Copiar". */
  copiable?: string;
  tono?: 'info' | 'error';
  /** Con dato copiable, pide confirmar que ya se guardó antes de cerrar. */
  confirmarCopia?: boolean;
}

type ConfirmState =
  | (ConfirmOptions & { tipo: 'confirmar'; step: 1 | 2 })
  | (PedirTextoOptions & { tipo: 'texto' })
  | (AvisoOptions & { tipo: 'aviso' });

/**
 * Reemplazo de window.confirm() para acciones potencialmente dañinas
 * (eliminar, cancelar, rechazar, etc.) en cualquier CRUD de la app.
 *
 * En vez de un solo diálogo nativo (fácil de confirmar por accidente con un
 * doble clic o Enter apresurado), pide DOS confirmaciones explícitas en
 * pasos separados antes de resolver `true`:
 *   1) Un modal con el mensaje de la acción — "Cancelar" / "Continuar".
 *   2) Un segundo modal, ya en tono de advertencia final — "Cancelar" /
 *      el texto de confirmación (p.ej. "Sí, eliminar").
 *
 * Uso:
 *   const ok = await this.confirmSvc.ask({
 *     title: 'Eliminar curso',
 *     message: `¿Eliminar "${course.name}"?`,
 *   });
 *   if (!ok) return;
 *   // ... proceder con la acción destructiva
 */
@Injectable({ providedIn: 'root' })
export class ConfirmDialogService {
  readonly state = signal<ConfirmState | null>(null);
  /** Texto que escribe el usuario en el modo "texto". */
  readonly texto = signal('');
  private resolver: ((value: unknown) => void) | null = null;
  /** Lo que devuelve cancelar según el modo: false (confirmar), null (texto), nada (aviso). */
  private alCancelar: unknown = false;

  private abrir<T>(estado: ConfirmState, alCancelar: unknown): Promise<T> {
    // Si ya había un diálogo pendiente sin resolver, se cancela para no dejar promesas colgadas.
    this.resolver?.(this.alCancelar);
    this.alCancelar = alCancelar;
    return new Promise<T>((resolve) => {
      this.resolver = resolve as (value: unknown) => void;
      this.state.set(estado);
    });
  }

  ask(options: ConfirmOptions): Promise<boolean> {
    return this.abrir<boolean>({ ...options, tipo: 'confirmar', step: 1 }, false);
  }

  /** Devuelve el texto escrito (recortado) o null si se cancela. */
  pedirTexto(options: PedirTextoOptions): Promise<string | null> {
    this.texto.set(options.valorInicial ?? '');
    return this.abrir<string | null>({ ...options, tipo: 'texto' }, null);
  }

  avisar(options: AvisoOptions): Promise<void> {
    return this.abrir<void>({ ...options, tipo: 'aviso' }, undefined);
  }

  advance() {
    this.state.update((s) => (s?.tipo === 'confirmar' ? { ...s, step: 2 } : s));
  }

  confirm() {
    const s = this.state();
    this.cerrar(s?.tipo === 'texto' ? this.texto().trim() : s?.tipo === 'aviso' ? undefined : true);
  }

  cancel() {
    // Un aviso con dato por guardar no se cierra con un clic afuera por accidente.
    const s = this.state();
    if (s?.tipo === 'aviso' && s.confirmarCopia) return;
    this.cerrar(this.alCancelar);
  }

  private cerrar(valor: unknown) {
    this.resolver?.(valor);
    this.resolver = null;
    this.state.set(null);
  }
}
