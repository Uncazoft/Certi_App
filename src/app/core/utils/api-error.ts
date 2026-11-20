/**
 * ¿Falló por la red (sin respuesta o tiempo agotado) y no porque el servidor lo
 * rechazara? Sirve para decidir si algo se guarda para reenviarlo después.
 * Ojo: tras un tiempo agotado el servidor pudo haberlo hecho; solo se reenvía lo
 * que es idempotente (p. ej. la asistencia, donde gana la captura más reciente).
 */
export function esFallaDeRed(err: unknown): boolean {
  if (err === null || typeof err !== 'object') return false;
  const e = err as { status?: unknown; error?: { codigo?: unknown } };
  return e.status === 0 || (e.status === 408 && e.error?.codigo === 'TIEMPO_AGOTADO');
}

/**
 * Mensaje que devolvió el backend (texto o lista de NestJS) o uno genérico si no
 * trae ninguno. En fallas del servidor o tiempo agotado se añade el código de la
 * petición (rastreoInterceptor) para poder buscarla en los registros.
 */
export function apiErrorMessage(err: unknown): string {
  const texto = mensajeBase(err);
  const e = (err ?? {}) as { status?: number; error?: { idPeticion?: unknown } };
  const id = e.error?.idPeticion;
  return typeof id === 'string' && ((e.status ?? 0) >= 500 || e.status === 408) ? `${texto} (código ${id.slice(0, 8)})` : texto;
}

function mensajeBase(err: unknown): string {
  // status 0: no hubo respuesta. Se distingue si el dispositivo está sin internet
  // o si hay red pero el servidor no contesta (apagado, caído o bloqueado por CORS).
  if (err !== null && typeof err === 'object' && (err as { status?: unknown }).status === 0) {
    return typeof navigator !== 'undefined' && !navigator.onLine
      ? 'Sin conexión a internet. Revisa tu red e intenta de nuevo.'
      : 'No hay conexión con el servidor. Revisa tu conexión e intenta de nuevo.';
  }
  // 413 del propio servidor (JSON demasiado grande): Express responde en inglés.
  // Los 413 de archivos ya traen su mensaje en español y pasan tal cual.
  if (err !== null && typeof err === 'object' && (err as { status?: unknown }).status === 413
    && /entity too large/i.test(String((err as { error?: { message?: unknown } }).error?.message ?? ''))) {
    return 'La información enviada es demasiado grande. Si incluye una firma, bórrala y vuelve a firmar con un trazo más sencillo.';
  }
  if (
    err !== null && typeof err === 'object' && 'error' in err &&
    (err as { error: unknown }).error !== null && typeof (err as { error: unknown }).error === 'object' &&
    'message' in (err as { error: Record<string, unknown> }).error
  ) {
    const msg = (err as { error: { message: unknown } }).error.message;
    return Array.isArray(msg) ? (msg as string[]).join(', ') : String(msg);
  }
  return 'Ocurrió un error. Intenta de nuevo.';
}
