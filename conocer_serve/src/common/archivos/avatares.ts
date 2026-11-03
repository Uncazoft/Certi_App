/**
 * Fotos de perfil privadas. El bucket `avatars` no es público: `users.avatar_url`
 * guarda la ruta dentro del bucket (p. ej. `<id>/avatar.jpg`) y, cada vez que el
 * backend entrega un usuario, la cambia por una URL firmada que caduca.
 *
 * Compatibilidad: las filas anteriores guardan la URL pública completa
 * (`…/storage/v1/object/public/avatars/<id>/avatar.jpg?v=…`). `rutaAvatar` saca
 * de ella la ruta, así que esas fotos se siguen viendo aunque el bucket ya sea
 * privado y sin migrar los datos.
 */

export const AVATAR_BUCKET = 'avatars';

/**
 * Vigencia de la URL firmada. Una hora alcanza para una sesión de trabajo: la
 * imagen ya cargada queda en la caché del navegador, y el panel vuelve a pedir
 * el perfil (con una URL nueva) cada vez que se abre.
 */
export const AVATAR_URL_TTL_S = 60 * 60;

/** Ruta del archivo dentro del bucket, venga como ruta o como URL pública histórica. */
export function rutaAvatar(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const sinQuery = valor.split('?')[0];
  if (!/^https?:\/\//i.test(sinQuery)) return sinQuery || null;
  const marca = `/${AVATAR_BUCKET}/`;
  const i = sinQuery.indexOf(marca);
  return i >= 0 ? decodeURIComponent(sinQuery.slice(i + marca.length)) || null : null;
}

interface StorageFirmas {
  from(bucket: string): {
    createSignedUrls(paths: string[], expiresIn: number): Promise<{
      data: { path: string | null; signedUrl: string | null; error: string | null }[] | null;
      error: unknown;
    }>;
  };
}

/**
 * Cambia `avatar_url` de cada fila por su URL firmada, con una sola llamada a
 * Storage para toda la lista. Si una foto no se puede firmar (no existe o falla
 * Storage), esa fila queda sin foto en lugar de exponer la ruta.
 */
export async function firmarAvatares<T extends { avatar_url?: string | null }>(storage: StorageFirmas, filas: T[]): Promise<T[]> {
  const rutas = filas.map((f) => rutaAvatar(f.avatar_url));
  const unicas = [...new Set(rutas.filter((r): r is string => !!r))];
  if (!unicas.length) return filas.map((f) => (f.avatar_url ? { ...f, avatar_url: null } : f));

  const firmadas = new Map<string, string>();
  const { data } = await storage.from(AVATAR_BUCKET).createSignedUrls(unicas, AVATAR_URL_TTL_S);
  for (const d of data ?? []) if (d.path && d.signedUrl && !d.error) firmadas.set(d.path, d.signedUrl);

  return filas.map((f, i) => {
    const ruta = rutas[i];
    return { ...f, avatar_url: ruta ? firmadas.get(ruta) ?? null : null };
  });
}

/** Lo mismo para un solo usuario. */
export async function firmarAvatar<T extends { avatar_url?: string | null }>(storage: StorageFirmas, fila: T): Promise<T> {
  return (await firmarAvatares(storage, [fila]))[0];
}
