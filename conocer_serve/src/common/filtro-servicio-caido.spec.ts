import { ArgumentsHost, ConflictException } from '@nestjs/common';
import { FiltroServicioCaido } from './filtro-servicio-caido';

/** P5: cómo responde el backend cuando falla un servicio interno o algo inesperado. */
function host() {
  const req = { method: 'POST', path: '/api/prueba', idPeticion: 'id-12345678' };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const h = {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ArgumentsHost;
  return { h, res };
}

describe('P5 · filtro de fallas del backend', () => {
  const filtro = new FiltroServicioCaido();
  beforeAll(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));

  it('Supabase sin responder (caso C) → 503 SERVICIO_NO_DISPONIBLE con el id de la petición', () => {
    const { h, res } = host();
    filtro.catch(new ConflictException('TypeError: fetch failed'), h);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'SERVICIO_NO_DISPONIBLE', idPeticion: 'id-12345678' }));
  });

  it('tiempo agotado de la consulta → también 503', () => {
    const { h, res } = host();
    filtro.catch(new Error('The operation was aborted due to timeout'), h);
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it('doble envío frenado por UNIQUE → 409 DUPLICADO entendible', () => {
    const { h, res } = host();
    filtro.catch(new ConflictException('duplicate key value violates unique constraint "cp_una_por_solicitud"'), h);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'DUPLICADO' }));
  });

  it('error inesperado → 500 sin detalles técnicos, con el id para reportarlo', () => {
    const { h, res } = host();
    filtro.catch(new TypeError("Cannot read properties of undefined (reading 'id')"), h);
    expect(res.status).toHaveBeenCalledWith(500);
    const cuerpo = res.json.mock.calls[0][0];
    expect(cuerpo.idPeticion).toBe('id-12345678');
    expect(JSON.stringify(cuerpo)).not.toContain('Cannot read');
  });
});
