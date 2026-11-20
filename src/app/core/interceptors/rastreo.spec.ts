import { nuevoIdPeticion } from './rastreo.interceptor';
import { apiErrorMessage } from '../utils/api-error';

describe('rastreo de peticiones', () => {
  it('genera ids distintos y válidos para el servidor', () => {
    const a = nuevoIdPeticion();
    expect(a).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(nuevoIdPeticion()).not.toBe(a);
  });

  it('muestra el código solo en fallas del servidor o tiempo agotado', () => {
    const conId = (status: number) => ({ status, error: { message: 'Algo falló.', idPeticion: '1a2b3c4d-5e6f' } });
    expect(apiErrorMessage(conId(500))).toBe('Algo falló. (código 1a2b3c4d)');
    expect(apiErrorMessage(conId(408))).toBe('Algo falló. (código 1a2b3c4d)');
    expect(apiErrorMessage(conId(409))).toBe('Algo falló.');
  });
});
