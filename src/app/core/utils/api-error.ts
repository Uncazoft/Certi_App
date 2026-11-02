/** Mensaje que devolvió el backend (texto o lista de NestJS) o uno genérico si no trae ninguno. */
export function apiErrorMessage(err: unknown): string {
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
