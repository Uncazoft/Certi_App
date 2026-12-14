import { ConflictException } from '@nestjs/common';
import { FakeSupabase } from '../../test/fake-supabase';
import { documentosFaltantes, exigirDocumentos } from './documentos-requeridos';

describe('Documentos obligatorios', () => {
  const docs = (...l: [string, string][]) => l.map(([type, status]) => ({ type, status }));

  it('para enviar la ficha bastan subidos; uno rechazado no cuenta', () => {
    expect(documentosFaltantes(docs(['INE', 'pending'], ['CURP', 'validated'], ['FOTOGRAFIA', 'rejected']), 'subidos')).toEqual(['FOTOGRAFIA']);
    expect(documentosFaltantes(docs(['INE', 'pending'], ['CURP', 'pending'], ['FOTOGRAFIA', 'pending']), 'subidos')).toEqual([]);
  });

  it('para entrar a un grupo tienen que estar validados', () => {
    expect(documentosFaltantes(docs(['INE', 'validated'], ['CURP', 'pending'], ['FOTOGRAFIA', 'validated']), 'validados')).toEqual(['CURP']);
  });

  it('los opcionales no se piden', () => {
    expect(documentosFaltantes(docs(['INE', 'validated'], ['CURP', 'validated'], ['FOTOGRAFIA', 'validated']), 'validados')).toEqual([]);
  });

  it('lee los del candidato y, si es evaluador, los de su expediente', async () => {
    const db = new FakeSupabase();
    const u = db.seed('users', { role: 'EVALUADOR' });
    const p = db.seed('participants', { user_id: u.id });
    db.seed('documents', { participant_id: p.id, type: 'INE', status: 'validated' });
    db.seed('evaluator_documents', { user_id: u.id, type: 'CURP', status: 'validated' });
    await expect(exigirDocumentos(db.admin as never, u.id, 'validados')).rejects.toThrow(/Fotografía/);
    db.seed('evaluator_documents', { user_id: u.id, type: 'FOTOGRAFIA', status: 'validated' });
    await expect(exigirDocumentos(db.admin as never, u.id, 'validados')).resolves.toBeUndefined();
  });

  it('sin registro de participante, faltan todos', async () => {
    const db = new FakeSupabase();
    await expect(exigirDocumentos(db.admin as never, 'nadie', 'subidos')).rejects.toBeInstanceOf(ConflictException);
  });
});
