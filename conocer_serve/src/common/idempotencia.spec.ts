import { decidir, huellaDe, MS_ABANDONADA } from './idempotencia.interceptor';

const ahora = Date.parse('2026-11-20T12:00:00Z');
const fila = (cambios: Record<string, unknown> = {}) => ({
  clave: 'k', user_id: 'u1', huella: 'h', estado: 'completada' as const, status_code: null, respuesta: { ok: true },
  creado_at: new Date(ahora - 1000).toISOString(), expira_at: new Date(ahora + 3_600_000).toISOString(), ...cambios,
});

describe('idempotencia: decidir', () => {
  it('misma clave y mismos datos ya completada: se repite la respuesta', () => {
    expect(decidir(fila(), 'u1', 'h', ahora)).toBe('repetir');
  });
  it('todavía en curso: no se ejecuta otra vez', () => {
    expect(decidir(fila({ estado: 'procesando' }), 'u1', 'h', ahora)).toBe('en_curso');
  });
  it('otros datos u otro usuario con la misma clave: se rechaza', () => {
    expect(decidir(fila(), 'u1', 'otra', ahora)).toBe('distinta');
    expect(decidir(fila(), 'u2', 'h', ahora)).toBe('distinta');
  });
  it('caducada o abandonada a la mitad: se puede ejecutar de nuevo', () => {
    expect(decidir(fila({ expira_at: new Date(ahora - 1).toISOString() }), 'u1', 'h', ahora)).toBe('reintentar');
    expect(decidir(fila({ estado: 'procesando', creado_at: new Date(ahora - MS_ABANDONADA - 1).toISOString() }), 'u1', 'h', ahora)).toBe('reintentar');
  });
});

describe('idempotencia: huella', () => {
  it('cambia si cambian los datos, el método o la ruta', () => {
    const base = huellaDe('POST', '/api/x', { a: 1 });
    expect(huellaDe('POST', '/api/x', { a: 1 })).toBe(base);
    expect(huellaDe('POST', '/api/x', { a: 2 })).not.toBe(base);
    expect(huellaDe('PATCH', '/api/x', { a: 1 })).not.toBe(base);
  });
});
