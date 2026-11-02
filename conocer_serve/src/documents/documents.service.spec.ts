import { ForbiddenException } from '@nestjs/common';
import { DocumentsService } from './documents.service';

/** Consulta falsa: registra los filtros y resuelve con lo que indique el caso de prueba. */
function fakeSupabase(resolve: (table: string, filters: Record<string, unknown>) => { data: unknown; error?: unknown }) {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const q: any = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k: string, v: unknown) => { filters[k] = v; return q; },
      neq: () => q,
      in: (k: string, v: unknown) => { filters[k] = v; return q; },
      single: () => Promise.resolve(resolve(table, filters)),
      then: (ok: (r: unknown) => unknown) => Promise.resolve(resolve(table, filters)).then(ok),
    };
    return q;
  };
  return {
    admin: {
      from,
      storage: { from: () => ({ createSignedUrl: () => Promise.resolve({ data: { signedUrl: 'url' }, error: null }) }) },
    },
  };
}

describe('DocumentsService: acceso a documentos de candidatos', () => {
  const evaluador = { id: 'ev-1', role: 'EVALUADOR', email: '' };
  const procesos = [{ participant_id: 'p-asignado', evaluator_id: 'ev-1' }];

  const build = () => new DocumentsService(
    fakeSupabase((table, f) => {
      if (table === 'certification_processes') {
        return { data: procesos.filter((p) => p.participant_id === f.participant_id && p.evaluator_id === f.evaluator_id) };
      }
      if (table === 'documents' && f.id) {
        return { data: { id: f.id, file_path: 'x', participant_id: f.id === 'doc-asignado' ? 'p-asignado' : 'p-ajeno' } };
      }
      return { data: [{ id: 'doc' }] };
    }) as never,
    {} as never, { log: jest.fn() } as never, {} as never,
  );

  it('un evaluador no puede listar todos los documentos', async () => {
    await expect(build().list(evaluador)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('un evaluador no ve los de un candidato que no tiene asignado', async () => {
    await expect(build().list(evaluador, 'p-ajeno')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(build().getSignedUrl('doc-ajeno', evaluador)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('un evaluador sí ve los de su candidato asignado', async () => {
    await expect(build().list(evaluador, 'p-asignado')).resolves.toEqual([{ id: 'doc' }]);
    await expect(build().getSignedUrl('doc-asignado', evaluador)).resolves.toEqual({ url: 'url' });
  });

  it('un administrador sigue viendo todo', async () => {
    await expect(build().list({ id: 'a', role: 'ADMIN', email: '' })).resolves.toEqual([{ id: 'doc' }]);
  });
});
