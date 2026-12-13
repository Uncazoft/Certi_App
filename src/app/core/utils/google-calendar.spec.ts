import { enlaceGoogleCalendar } from './google-calendar';

const fechas = (url: string) => new URL(url).searchParams.get('dates');

describe('enlace a Google Calendar', () => {
  it('con rango de horas usa inicio y fin', () => {
    expect(fechas(enlaceGoogleCalendar({ titulo: 'Evaluación', fecha: '2026-12-20', horario: '10:00 a 13:30' })))
      .toBe('20261220T100000/20261220T133000');
  });
  it('con una sola hora dura una hora; entiende p. m.', () => {
    expect(fechas(enlaceGoogleCalendar({ titulo: 'x', fecha: '2026-12-20', horario: '4 p. m.' })))
      .toBe('20261220T160000/20261220T170000');
  });
  it('sin hora es de todo el día (también a fin de mes)', () => {
    expect(fechas(enlaceGoogleCalendar({ titulo: 'x', fecha: '2026-12-31' }))).toBe('20261231/20270101');
  });
  it('lleva título, lugar, zona horaria y abre la plantilla de Google', () => {
    const u = new URL(enlaceGoogleCalendar({ titulo: 'Evaluación EC0217', fecha: '2026-12-20', lugar: 'Aula 3', detalle: 'Lleva tu INE' }));
    expect(u.origin + u.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(u.searchParams.get('action')).toBe('TEMPLATE');
    expect(u.searchParams.get('text')).toBe('Evaluación EC0217');
    expect(u.searchParams.get('location')).toBe('Aula 3');
    expect(u.searchParams.get('details')).toBe('Lleva tu INE');
    expect(u.searchParams.get('ctz')).toBe('America/Mexico_City');
  });
});
