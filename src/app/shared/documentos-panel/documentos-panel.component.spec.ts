import { DocumentoPanel, estadoTipo } from './documentos-panel.component';

describe('estadoTipo', () => {
  const doc = (type: string, status: DocumentoPanel['status']): DocumentoPanel => ({ id: type + status, type, file_name: 'x.pdf', status });

  it('el mejor estado gana y lo no subido queda como missing', () => {
    const docs = [doc('INE', 'rejected'), doc('INE', 'pending'), doc('CURP', 'rejected'), doc('FOTO', 'validated'), doc('FOTO', 'rejected')];
    expect(estadoTipo(docs, 'INE')).toBe('pending');
    expect(estadoTipo(docs, 'CURP')).toBe('rejected');
    expect(estadoTipo(docs, 'FOTO')).toBe('validated');
    expect(estadoTipo(docs, 'OTRO')).toBe('missing');
  });
});
