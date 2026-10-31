import { EVALUATOR_DOCUMENT_TYPES, puedeVerDocumento, tiposPendientes } from './evaluator-documents.rules';

describe('evaluator-documents.rules', () => {
  it('pide todos los documentos mientras no haya ninguno validado', () => {
    expect(tiposPendientes([])).toEqual([...EVALUATOR_DOCUMENT_TYPES]);
    expect(tiposPendientes([{ type: 'INE', status: 'pending' }, { type: 'CURP', status: 'rejected' }])).toContain('INE');
  });

  it('el expediente queda completo con un validado de cada tipo, aunque haya otro rechazado', () => {
    const docs = EVALUATOR_DOCUMENT_TYPES.map((type) => ({ type, status: 'validated' }));
    expect(tiposPendientes([...docs, { type: 'CERTIFICADO', status: 'rejected' }])).toEqual([]);
  });

  it('solo el dueño y los administradores abren un documento', () => {
    const owner = 'evaluador-1';
    expect(puedeVerDocumento({ id: owner, role: 'EVALUADOR' }, owner)).toBe(true);
    expect(puedeVerDocumento({ id: 'admin', role: 'ADMIN' }, owner)).toBe(true);
    expect(puedeVerDocumento({ id: 'root', role: 'SUPER_ADMIN' }, owner)).toBe(true);
    expect(puedeVerDocumento({ id: 'evaluador-2', role: 'EVALUADOR' }, owner)).toBe(false);
    expect(puedeVerDocumento({ id: 'grupo', role: 'GRUPO_DICTAMEN' }, owner)).toBe(false);
    expect(puedeVerDocumento({ id: 'candidato', role: 'CANDIDATO' }, owner)).toBe(false);
  });
});
