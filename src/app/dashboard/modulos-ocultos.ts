/**
 * Cursos (capacitación y autoinscripción a grupos) todavía no están listos:
 * por ahora solo funciona la certificación. Con `false` se ocultan sus
 * pestañas, tarjetas del perfil y accesos directos en todos los roles.
 * Para volver a mostrarlos basta con poner `true`; el código sigue ahí.
 */
export const CURSOS_HABILITADOS = false;

/** Pestañas del panel que pertenecen a cursos. */
export const PESTANAS_CURSOS = ['capacitacion', 'mis-cursos'];

/** Tarjetas de "Mi perfil" que pertenecen a cursos. */
export const TARJETAS_CURSOS = ['cursos-disponibles', 'mis-cursos'];

/** ¿Esta pestaña está oculta porque es de cursos? */
export function pestanaOculta(tab: string): boolean {
  return !CURSOS_HABILITADOS && PESTANAS_CURSOS.includes(tab);
}
