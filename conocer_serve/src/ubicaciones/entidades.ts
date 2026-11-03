/**
 * Entidades federativas con los nombres que usa la Ficha de Registro (los mismos
 * del catálogo de la CURP en el frontend). Sepomex usa nombres oficiales largos,
 * como "Coahuila de Zaragoza", que se traducen a esta lista.
 */
export const ENTIDADES = [
  'Aguascalientes', 'Baja California', 'Baja California Sur', 'Campeche', 'Chiapas', 'Chihuahua',
  'Ciudad de México', 'Coahuila', 'Colima', 'Durango', 'Guanajuato', 'Guerrero', 'Hidalgo', 'Jalisco',
  'México', 'Michoacán', 'Morelos', 'Nayarit', 'Nuevo León', 'Oaxaca', 'Puebla', 'Querétaro',
  'Quintana Roo', 'San Luis Potosí', 'Sinaloa', 'Sonora', 'Tabasco', 'Tamaulipas', 'Tlaxcala',
  'Veracruz', 'Yucatán', 'Zacatecas',
];

export const normalizar = (s: string) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** ¿El nombre corto del catálogo y el oficial de Sepomex son la misma entidad? */
export function mismaEntidad(catalogo: string, oficial: string): boolean {
  const a = normalizar(catalogo);
  const b = normalizar(oficial);
  return !!a && (a === b || b.startsWith(`${a} de `));
}

/** Nombre del catálogo para un estado oficial, o el oficial si no está en la lista. */
export function entidadDelCatalogo(oficial: string): string {
  return ENTIDADES.find((e) => mismaEntidad(e, oficial)) ?? oficial;
}
