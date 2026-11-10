import { celdaDe } from './avance-grupo.component';

describe('avance-grupo: celdaDe', () => {
  const r = (estado: 'hecha' | 'te_toca' | 'en_espera' | 'bloqueada' | 'pendiente') =>
    ({ codigo: 'X', nombre: 'X', estado, motivo: null });

  it('reduce los estados de la ruta a hecha, en curso y pendiente', () => {
    expect(celdaDe(r('hecha'))).toBe('hecha');
    expect(celdaDe(r('te_toca'))).toBe('en_curso');
    expect(celdaDe(r('en_espera'))).toBe('en_curso');
    expect(celdaDe(r('bloqueada'))).toBe('pendiente');
    expect(celdaDe(r('pendiente'))).toBe('pendiente');
    expect(celdaDe(undefined)).toBe('pendiente');
  });
});
