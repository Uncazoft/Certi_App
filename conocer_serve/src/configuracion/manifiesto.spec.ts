import { CONFIG_POR_DEFECTO, ConfiguracionService } from './configuracion.service';

/** El manifest de la PWA cambia de nombre según la marca elegida por el super admin. */
function servicioCon(marca: unknown) {
  const svc = new ConfiguracionService({} as never, {} as never);
  jest.spyOn(svc, 'obtener').mockResolvedValue({ ...CONFIG_POR_DEFECTO, app: { marca } } as never);
  return svc;
}

describe('manifest de la PWA', () => {
  it('con la marca CONOCER se instala como CONOCER', async () => {
    const m = await servicioCon('conocer').manifiesto();
    expect(m.short_name).toBe('CONOCER');
    expect(m.start_url).toBe('/dashboard');
    expect(m.icons.every((i) => i.src.startsWith('/'))).toBe(true);
  });

  it('con la marca Baikal cambia el nombre', async () => {
    const m = await servicioCon('baikal').manifiesto();
    expect(m.name).toBe('BAIKAL ESTRATEGIA');
    expect(m.short_name).toBe('BAIKAL');
  });

  it('una marca desconocida cae en BAIKAL, la empresa', async () => {
    expect((await servicioCon('otra').manifiesto()).short_name).toBe('BAIKAL');
  });
});
