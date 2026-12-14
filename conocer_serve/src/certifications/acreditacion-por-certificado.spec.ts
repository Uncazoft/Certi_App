import { FakeSupabase } from '../../test/fake-supabase';
import { CertificationsService } from './certifications.service';

describe('Acreditación por certificado propio', () => {
  const montar = (role = 'EVALUADOR') => {
    const db = new FakeSupabase();
    const u = db.seed('users', { role });
    const est = db.seed('estandares', { codigo: 'EC1268', nombre: 'Atención al usuario' });
    return { db, u, est, svc: new CertificationsService(db as never) };
  };

  it('el evaluador queda acreditado en el estándar en que se certificó', async () => {
    const { db, u, est, svc } = montar();
    await expect(svc.acreditarPorCertificado(u.id, est.id)).resolves.toBe(true);
    expect(db.rows('certifications')[0]).toMatchObject({ user_id: u.id, estandar_id: est.id, type: 'STANDARD', code: 'EC1268', status: 'vigente' });
  });

  it('no duplica si ya tiene la acreditación vigente', async () => {
    const { db, u, est, svc } = montar();
    await svc.acreditarPorCertificado(u.id, est.id);
    await expect(svc.acreditarPorCertificado(u.id, est.id)).resolves.toBe(false);
    expect(db.rows('certifications')).toHaveLength(1);
  });

  it('un candidato no recibe acreditación de evaluador', async () => {
    const { db, u, est, svc } = montar('CANDIDATO');
    await expect(svc.acreditarPorCertificado(u.id, est.id)).resolves.toBe(false);
    expect(db.rows('certifications')).toHaveLength(0);
  });

  it('al volverse evaluador, sus certificados vigentes cuentan', async () => {
    const { db, u, est, svc } = montar();
    const part = db.seed('participants', { user_id: u.id });
    const proc = db.seed('certification_processes', { estandar_id: est.id, participant_id: part.id });
    db.seed('certificates', { participant_id: part.id, process_id: proc.id, status: 'vigente', expires_at: null });
    const proc2 = db.seed('certification_processes', { estandar_id: 'otro', participant_id: part.id });
    db.seed('certificates', { participant_id: part.id, process_id: proc2.id, status: 'revocado', expires_at: null });
    await expect(svc.acreditarCertificadosDe(u.id)).resolves.toBe(1);
    expect(db.rows('certifications').map((c) => c.estandar_id)).toEqual([est.id]);
  });
});
