import { fechaLarga } from './formatos.template';

describe('fechaLarga', () => {
  it('no recorre un día las fechas sin hora', () => {
    expect(fechaLarga('2026-12-18')).toMatch(/18/);
    expect(fechaLarga('2026-12-18T00:00:00+00:00')).toMatch(/18/);
    expect(fechaLarga('2026-12-18 00:00:00+00')).toMatch(/18/);
  });
});
