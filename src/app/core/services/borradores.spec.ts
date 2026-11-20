import { BorradoresService, DIAS_BORRADOR, EnlaceBorrador, vigente } from './borradores.service';

/** Servicio falso en memoria (sin IndexedDB ni espera). */
function servicioFalso() {
  const datos = new Map<string, { datos: unknown; guardado: string }>();
  const svc = {
    leer: async (c: string) => datos.get(c) ?? null,
    guardar: (c: string, d: unknown) => { datos.set(c, { datos: d, guardado: new Date().toISOString() }); },
    borrar: async (c: string) => { datos.delete(c); },
  };
  return { svc: svc as unknown as BorradoresService, datos };
}

describe('borradores', () => {
  it('caduca a los días indicados', () => {
    const ahora = Date.parse('2026-11-19T12:00:00Z');
    expect(vigente('2026-11-18T12:00:00Z', ahora)).toBe(true);
    expect(vigente(new Date(ahora - DIAS_BORRADOR * 86_400_000 - 1).toISOString(), ahora)).toBe(false);
    expect(vigente('no es fecha', ahora)).toBe(false);
  });

  it('no guarda mientras lo escrito sea igual a lo cargado; recupera y descarta', async () => {
    const { svc, datos } = servicioFalso();
    let form: Record<string, unknown> = { lugar: 'Aula 1' };
    const enlace = new EnlaceBorrador(svc, () => ({ ...form }), d => { form = { ...form, ...d }; });

    await enlace.iniciar('plan:1');
    enlace.cambio();
    expect(datos.size).toBe(0);
    expect(enlace.recuperado()).toBeNull();

    form = { lugar: 'Aula 3' };
    enlace.cambio();
    expect(datos.get('plan:1')?.datos).toEqual({ lugar: 'Aula 3' });

    // Al volver a abrir (con lo del servidor) se aplica el borrador.
    form = { lugar: 'Aula 1' };
    const otro = new EnlaceBorrador(svc, () => ({ ...form }), d => { form = { ...form, ...d }; });
    await otro.iniciar('plan:1');
    expect(form).toEqual({ lugar: 'Aula 3' });
    expect(otro.recuperado()).not.toBeNull();

    await otro.descartar();
    expect(form).toEqual({ lugar: 'Aula 1' });
    expect(datos.size).toBe(0);
  });

  it('al enviar se borra el borrador de la clave con que se editó', async () => {
    const { svc, datos } = servicioFalso();
    let form: Record<string, unknown> = { a: 1 };
    const enlace = new EnlaceBorrador(svc, () => ({ ...form }), d => { form = { ...form, ...d }; });
    await enlace.iniciar('plan:1:v0');
    form = { a: 2 };
    enlace.cambio();
    const clave = enlace.clave;
    await enlace.iniciar('plan:1:v1'); // la recarga tras guardar cambia la versión
    await enlace.enviado(clave);
    expect(datos.size).toBe(0);
  });
});
