import { estaConcluido, estaPendiente, faltantesExpediente, satisfaccionPromedio, toCsv } from './reports.rules';

describe('reports.rules', () => {
  it('promedia en escala de 1 a 4 e invierte la pregunta negativa', () => {
    const preguntas = [{ key: 'q1' }, { key: 'q4', invertida: true }];
    expect(satisfaccionPromedio([{ q1: '4', q4: '1' }], preguntas)).toBe(4);
    expect(satisfaccionPromedio([{ q1: '1', q4: '4' }], preguntas)).toBe(1);
    expect(satisfaccionPromedio([], preguntas)).toBeNull();
    expect(satisfaccionPromedio([{ q1: 'x' }], preguntas)).toBeNull();
  });

  it('clasifica los estados del proceso', () => {
    expect(estaPendiente('EVALUACION')).toBe(true);
    expect(estaPendiente('CANCELADO')).toBe(false);
    expect(estaConcluido('CIERRE')).toBe(true);
    expect(estaConcluido('AUN_NO_COMPETENTE')).toBe(true);
  });

  it('solo exige lo que ya debería existir en la etapa actual', () => {
    const base = { documentosValidados: ['INE', 'CURP', 'FOTOGRAFIA'], derechos: true, diagnostico: false, carta: false, planAcordado: false, evidenciasPendientes: 0 };
    expect(faltantesExpediente({ ...base, status: 'PREPARACION' })).toEqual([]);
    expect(faltantesExpediente({ ...base, status: 'DIAGNOSTICO' })).toEqual(['Diagnóstico sin concluir', 'Carta de interés sin firmar']);
    expect(faltantesExpediente({ ...base, status: 'EVALUACION', diagnostico: true, carta: true })).toEqual(['Plan de evaluación sin acordar']);
    expect(faltantesExpediente({ ...base, status: 'PREPARACION', documentosValidados: ['INE'], evidenciasPendientes: 2 }))
      .toEqual(['CURP sin validar', 'Fotografía sin validar', '2 evidencia(s) sin revisar']);
  });

  it('el CSV escapa comillas y neutraliza fórmulas', () => {
    expect(toCsv([['a"b', '=1+1', null, 3]])).toBe('﻿"a""b","\'=1+1","","3"');
  });
});
