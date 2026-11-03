/** Mensaje que devolvió el backend (texto o lista de NestJS) o uno genérico si no trae ninguno. */
export function apiErrorMessage(err: unknown): string {
  // status 0: no hubo respuesta (servidor apagado, sin red o bloqueado por CORS).
  if (err !== null && typeof err === 'object' && (err as { status?: unknown }).status === 0) {
    return 'No hay conexión con el servidor. Revisa tu conexión e intenta de nuevo.';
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
