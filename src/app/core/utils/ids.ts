/**
 * Id único. crypto.randomUUID solo existe en contextos seguros (https o
 * localhost): abierta por http con la IP de la red local (pruebas en el
 * celular) no está, y sin esto fallarían las operaciones críticas y la cola.
 * El respaldo cumple el formato que valida el servidor ([A-Za-z0-9_-], 16+).
 */
export function nuevoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const azar = (n: number) => {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      return Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
    }
    return Array.from({ length: n }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
  };
  return `${Date.now().toString(36)}-${azar(12)}`;
}
