/**
 * Almacén del dispositivo (IndexedDB), compartido por la cola sin conexión, las
 * copias para trabajar sin señal y los borradores. No usa localStorage: los
 * datos de candidatos no quedan en texto plano accesible a cualquier script ni
 * sobreviven al cierre de sesión (ver AuthService.logout).
 */
const BD = 'certiapp-sin-conexion';
const VERSION = 2;

/** pendientes: lo capturado sin señal · copias: datos para ver sin señal · borradores: formularios sin enviar. */
export type Almacen = 'pendientes' | 'copias' | 'borradores';
const ALMACENES: Almacen[] = ['pendientes', 'copias', 'borradores'];

function disponible() {
  return typeof indexedDB !== 'undefined';
}

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(BD, VERSION);
    r.onupgradeneeded = () => {
      for (const a of ALMACENES) if (!r.result.objectStoreNames.contains(a)) r.result.createObjectStore(a, { keyPath: 'id' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}

/** Una operación sobre un almacén. null si IndexedDB no está disponible (servidor, modo privado, bloqueado). */
export async function idb<T = unknown>(almacen: Almacen, modo: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T | null> {
  if (!disponible()) return null;
  try {
    const bd = await abrir();
    return await new Promise<T>((ok, mal) => {
      const t = bd.transaction(almacen, modo);
      const req = op(t.objectStore(almacen));
      req.onsuccess = () => ok(req.result as T);
      req.onerror = () => mal(req.error);
      t.oncomplete = () => bd.close();
    });
  } catch {
    return null;
  }
}

/** Vacía almacenes completos (al cerrar sesión). */
export async function vaciar(...almacenes: Almacen[]) {
  for (const a of almacenes) await idb(a, 'readwrite', s => s.clear());
}
