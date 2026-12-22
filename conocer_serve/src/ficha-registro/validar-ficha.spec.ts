import { validarFicha } from './ficha-registro.service';

describe('validarFicha', () => {
  const hoy = '2026-12-22';
  it('acepta una ficha completa', () => {
    expect(validarFicha({ fechaNacimiento: '1990-05-14', cuentaCertificacion: 'No', tieneDiscapacidad: 'No' }, hoy)).toBeNull();
  });
  it('rechaza fecha de nacimiento futura (CURP con siglo mal: 2090)', () => {
    expect(validarFicha({ fechaNacimiento: '2090-05-14' }, hoy)).toMatch(/futura/);
  });
  it('exige cuáles certificaciones si respondió Sí', () => {
    expect(validarFicha({ cuentaCertificacion: 'Sí', cualesCertificaciones: '  ' }, hoy)).toMatch(/certificaciones/);
  });
  it('exige un tipo de discapacidad si respondió Sí', () => {
    expect(validarFicha({ tieneDiscapacidad: 'Sí' }, hoy)).toMatch(/discapacidad/);
    expect(validarFicha({ tieneDiscapacidad: 'Sí', discapacidadVisual: true }, hoy)).toBeNull();
  });
});
