import { ForbiddenException, HttpException } from '@nestjs/common';
import { FakeSupabase } from '../../test/fake-supabase';
import { QuoteRequestsService } from './quote-requests.service';

describe('QuoteRequestsService', () => {
  const base = { nombre: 'Ana', correo: 'ANA@test.com', organizacion: 'Universidad', estandar: 'EC1268', participantes: 3, acepta_privacidad: true };
  const montar = () => {
    const db = new FakeSupabase();
    return { db, svc: new QuoteRequestsService(db as never, { notifyAdmins: jest.fn() } as never) };
  };

  it('guarda la solicitud y normaliza el correo', async () => {
    const { db, svc } = montar();
    await svc.create(base, '1.1.1.1');
    expect(db.rows('quote_requests')[0]).toMatchObject({ correo: 'ana@test.com', status: 'nueva' });
  });

  it('la institución es opcional', async () => {
    const { db, svc } = montar();
    const { organizacion: _o, ...sinOrg } = base;
    await svc.create(sinOrg, '4.4.4.4');
    expect(db.rows('quote_requests')[0]).toMatchObject({ organizacion: null });
  });

  it('exige aceptar el uso de datos', async () => {
    const { svc } = montar();
    await expect(svc.create({ ...base, acepta_privacidad: false }, '1.1.1.1')).rejects.toBeInstanceOf(HttpException);
  });

  it('ignora en silencio a los bots que llenan el campo oculto', async () => {
    const { db, svc } = montar();
    await expect(svc.create({ ...base, website: 'spam.com' }, '1.1.1.1')).resolves.toEqual({ ok: true });
    expect(db.rows('quote_requests')).toHaveLength(0);
  });

  it('limita los envíos por conexión', async () => {
    const { db, svc } = montar();
    for (let i = 0; i < 5; i++) await svc.create(base, '2.2.2.2');
    await expect(svc.create(base, '2.2.2.2')).rejects.toBeInstanceOf(HttpException);
    await svc.create(base, '3.3.3.3');
    expect(db.rows('quote_requests')).toHaveLength(6);
  });

  it('solo administradores consultan las solicitudes', async () => {
    const { svc } = montar();
    await expect(svc.list({ id: 'x', role: 'EVALUADOR' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.list({ id: 'x', role: 'ADMIN' })).resolves.toEqual([]);
  });
});
