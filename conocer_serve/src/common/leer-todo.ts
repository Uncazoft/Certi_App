/**
 * Lee todas las filas de una consulta, por páginas.
 *
 * PostgREST (Supabase) devuelve como máximo `max_rows` filas por petición
 * (1000 por defecto) y corta el resto sin avisar. Para tablas que pueden
 * crecer, se pide de PAGINA en PAGINA hasta que una página venga incompleta.
 *
 * `consulta` debe crear un builder nuevo cada vez (los builders de Supabase
 * no se reutilizan). Se recomienda ordenar por una columna estable para que
 * las páginas no se traslapen.
 *
 * Devuelve `truncado: true` si se alcanzó `maximo` sin terminar.
 */
export const PAGINA = 1000;

export async function leerTodo<T = any>(
  consulta: () => any,
  maximo = 100_000,
): Promise<{ filas: T[]; truncado: boolean; error: string | null }> {
  const filas: T[] = [];
  for (let desde = 0; desde < maximo; desde += PAGINA) {
    const hasta = Math.min(desde + PAGINA, maximo) - 1;
    const { data, error } = await consulta().range(desde, hasta);
    if (error) return { filas, truncado: false, error: error.message };
    const pagina = (data ?? []) as T[];
    filas.push(...pagina);
    if (pagina.length < hasta - desde + 1) return { filas, truncado: false, error: null };
  }
  return { filas, truncado: true, error: null };
}
