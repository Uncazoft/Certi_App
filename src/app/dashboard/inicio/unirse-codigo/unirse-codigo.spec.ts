import { limpiarCodigo } from './unirse-codigo.component';

describe('unirse-codigo: limpiarCodigo', () => {
  it('quita espacios y guiones y pasa a mayúsculas', () => {
    expect(limpiarCodigo(' k7pm-4qxa ')).toBe('K7PM4QXA');
  });
});
