import { idPara } from './rastreo';

describe('rastreo', () => {
  it('respeta el id válido del cliente y reemplaza el inválido', () => {
    expect(idPara('1a2b3c4d-5e6f')).toBe('1a2b3c4d-5e6f');
    const nuevo = idPara('<script>');
    expect(nuevo).not.toBe('<script>');
    expect(nuevo).toMatch(/^[0-9a-f-]{36}$/);
    expect(idPara(undefined)).toMatch(/^[0-9a-f-]{36}$/);
    expect(idPara(['a', 'b'])).toMatch(/^[0-9a-f-]{36}$/);
  });
});
