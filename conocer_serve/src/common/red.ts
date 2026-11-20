/**
 * Resiliencia de red del backend (P0): ninguna llamada a Supabase espera para
 * siempre, y cuando un servicio interno no responde se avisa con un 503 claro
 * (caso C: el servidor responde, pero un servicio interno falla).
 */

/** Tiempo máximo por defecto: consultas a la base de datos y archivos (Storage). */
export const MS_CONSULTA = 15_000;
export const MS_ARCHIVOS = 120_000;

/** fetch con tiempo máximo; los archivos tienen más margen que las consultas. */
export function fetchConLimite(msConsulta = MS_CONSULTA, msArchivos = MS_ARCHIVOS): typeof fetch {
  return (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const limite = AbortSignal.timeout(url.includes('/storage/v1/') ? msArchivos : msConsulta);
    const signal = init?.signal ? AbortSignal.any([init.signal, limite]) : limite;
    return fetch(input, { ...init, signal });
  };
}

/**
 * ¿El error viene de que un servicio interno (Supabase) no respondió o se cayó la
 * conexión, y no de una regla de negocio? Los servicios suelen relanzar el
 * `error.message` de Supabase dentro de una excepción, así que se mira el texto.
 */
export function esFallaDeServicio(mensaje: unknown): boolean {
  return typeof mensaje === 'string'
    && /fetch failed|aborted due to timeout|operation was aborted|TimeoutError|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|network/i.test(mensaje);
}

export const MENSAJE_SERVICIO = 'Un servicio interno (base de datos o archivos) no respondió a tiempo. Intenta de nuevo en un momento.';

/** La función de Postgres aún no existe (migración sin correr): se usa el camino anterior. */
export function faltaFuncion(error: { code?: string } | null | undefined): boolean {
  return !!error && (error.code === 'PGRST202' || error.code === '42883');
}

/** Choque con una restricción UNIQUE: el registro ya existe (p. ej. un envío doble). */
export function esDuplicado(mensaje: unknown): boolean {
  return typeof mensaje === 'string' && /duplicate key value violates unique constraint|23505/i.test(mensaje);
}

export const MENSAJE_DUPLICADO = 'Ese registro ya existe. Es posible que la operación ya se haya hecho: revisa antes de repetirla.';
