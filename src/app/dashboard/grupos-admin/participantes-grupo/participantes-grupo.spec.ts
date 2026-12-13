import { celdaCsv, diasDesde } from './participantes-grupo.component';

describe('participantes-grupo: utilidades', () => {
  it('cuenta días completos desde una fecha y 0 sin fecha', () => {
    const ahora = new Date('2026-11-09T12:00:00Z').getTime();
    expect(diasDesde('2026-11-01T12:00:00Z', ahora)).toBe(8);
    expect(diasDesde('2026-11-09T11:00:00Z', ahora)).toBe(0);
    expect(diasDesde(null, ahora)).toBe(0);
  });

  it('escapa comillas y vacíos en el CSV', () => {
    expect(celdaCsv('Ana "la" Pérez')).toBe('"Ana ""la"" Pérez"');
    expect(celdaCsv(null)).toBe('""');
    expect(celdaCsv(3)).toBe('"3"');
    expect(celdaCsv('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(celdaCsv('-5')).toBe('"\'-5"');
  });
});
