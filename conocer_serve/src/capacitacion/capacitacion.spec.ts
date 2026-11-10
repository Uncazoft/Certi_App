import { disponibilidad } from './capacitacion.service';

describe('capacitación: disponibilidad de elementos', () => {
  const items = [
    { id: 'a', titulo: 'Bienvenida', visible: true, requiere_anterior: false, disponible_desde: null },
    { id: 'b', titulo: 'Tema 1', visible: true, requiere_anterior: true, disponible_desde: null },
    { id: 'c', titulo: 'Oculto', visible: false, requiere_anterior: false, disponible_desde: null },
    { id: 'd', titulo: 'Tema 2', visible: true, requiere_anterior: false, disponible_desde: '2026-12-01' },
  ];

  it('bloquea por elemento anterior y por fecha, y no muestra lo oculto', () => {
    const r = disponibilidad(items, new Set(), '2026-11-09');
    expect(r.map((x) => x.id)).toEqual(['a', 'b', 'd']);
    expect(r[0].estado).toBe('disponible');
    expect(r[1]).toMatchObject({ estado: 'bloqueado', motivo: 'Se abre cuando termines «Bienvenida».' });
    expect(r[2].estado).toBe('bloqueado');
    expect(r[2].motivo).toContain('Disponible desde');
  });

  it('al terminar el anterior se abre el siguiente; lo hecho queda hecho', () => {
    const r = disponibilidad(items, new Set(['a']), '2026-12-02');
    expect(r.map((x) => x.estado)).toEqual(['hecho', 'disponible', 'disponible']);
  });
});
