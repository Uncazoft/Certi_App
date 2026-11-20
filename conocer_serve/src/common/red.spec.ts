import { esDuplicado, esFallaDeServicio, faltaFuncion, fetchConLimite } from './red';

describe('red: fallas de servicio', () => {
  it('reconoce caídas y tiempos agotados de Supabase', () => {
    expect(esFallaDeServicio('TypeError: fetch failed')).toBe(true);
    expect(esFallaDeServicio('The operation was aborted due to timeout')).toBe(true);
    expect(esFallaDeServicio('getaddrinfo ENOTFOUND xyz.supabase.co')).toBe(true);
  });
  it('no confunde reglas de negocio con fallas de red', () => {
    expect(esFallaDeServicio('El grupo ya está completo (cupo 25).')).toBe(false);
    expect(esFallaDeServicio(undefined)).toBe(false);
  });
});

describe('red: fetch con tiempo máximo', () => {
  const original = global.fetch;
  afterEach(() => { global.fetch = original; });

  it('corta una consulta que no responde', async () => {
    global.fetch = ((_: unknown, init?: RequestInit) => new Promise((_r, rechazar) => {
      init?.signal?.addEventListener('abort', () => rechazar(init.signal!.reason));
    })) as typeof fetch;
    await expect(fetchConLimite(20, 1000)('https://x.supabase.co/rest/v1/users')).rejects.toThrow();
  });

  it('da más margen a los archivos que a las consultas', async () => {
    global.fetch = ((_: unknown, init?: RequestInit) => new Promise((resolver, rechazar) => {
      const t = setTimeout(() => resolver(new Response('ok')), 50);
      init?.signal?.addEventListener('abort', () => { clearTimeout(t); rechazar(init.signal!.reason); });
    })) as typeof fetch;
    await expect(fetchConLimite(20, 1000)('https://x.supabase.co/storage/v1/object/evidences/a.pdf')).resolves.toBeInstanceOf(Response);
  });
});

describe('integridad (P2)', () => {
  it('reconoce el choque con una restricción UNIQUE', () => {
    expect(esDuplicado('duplicate key value violates unique constraint "cp_una_por_solicitud"')).toBe(true);
    expect(esDuplicado('El candidato ya tiene un proceso abierto.')).toBe(false);
    expect(esDuplicado(undefined)).toBe(false);
  });
  it('distingue la función de Postgres que aún no existe', () => {
    expect(faltaFuncion({ code: 'PGRST202' })).toBe(true);
    expect(faltaFuncion({ code: '42883' })).toBe(true);
    expect(faltaFuncion({ code: 'P0001' })).toBe(false);
    expect(faltaFuncion(null)).toBe(false);
  });
});
