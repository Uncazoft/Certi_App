import { vistaGlobal } from './reports.service';

describe('vistaGlobal (reportes del Super Admin)', () => {
  const ahora = new Date('2026-12-15T12:00:00Z');
  const procesos = [
    { id: 'a', status: 'CIERRE', created_at: '2026-10-01T00:00:00Z', completed_at: '2026-10-31T00:00:00Z', estandares: { codigo: 'EC0217', nombre: 'Cursos' } },
    { id: 'b', status: 'EVALUACION', created_at: '2026-12-02T00:00:00Z', completed_at: null, estandares: { codigo: 'EC0217', nombre: 'Cursos' } },
    { id: 'c', status: 'CANCELADO', created_at: '2026-12-03T00:00:00Z', completed_at: null, estandares: { codigo: 'EC0072', nombre: 'Turismo' } },
  ];
  const juicios = [{ process_id: 'a', result: 'competente' }, { process_id: 'b', result: 'aun_no_competente' }, { process_id: 'c', result: 'competente' }];
  const g = vistaGlobal(procesos, juicios, [{ status: 'enviada' }, { status: 'validada' }], [{ role: 'CANDIDATO' }, { role: 'ADMIN' }], ahora);

  it('arma 6 meses terminando en el actual', () => {
    expect(g.porMes.map((m) => m.mes)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(g.porMes.find((m) => m.mes === '2026-12')!.iniciados).toBe(2);
    expect(g.porMes.find((m) => m.mes === '2026-10')!.concluidos).toBe(1);
  });
  it('no cuenta cancelados en estándares ni en la tasa', () => {
    expect(g.porEstandar).toEqual([{ codigo: 'EC0217', nombre: 'Cursos', procesos: 2, competentes: 1 }]);
    expect(g.tasaCompetencia).toBe(50);
  });
  it('promedia días de los concluidos y arma el embudo', () => {
    expect(g.diasPromedio).toBe(30);
    expect(g.embudo.map((e) => e.total)).toEqual([1, 2, 2, 1, 1]);
  });
  it('sin datos no inventa números', () => {
    const v = vistaGlobal([], [], [], [], ahora);
    expect(v.tasaCompetencia).toBeNull();
    expect(v.diasPromedio).toBeNull();
  });
});
