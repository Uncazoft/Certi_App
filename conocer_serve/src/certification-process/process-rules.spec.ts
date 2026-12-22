import {
  accesoEtapa, aplicarCorreccion, calcularJuicio, canTransition, errorFechasPlan, errorFirmaEncuesta, errorJuicioAntesDeEvaluacion, esSituacionEmergente, isNextTramite,
  nivelPorCalificacion, nivelPorResultado,
} from './process-rules';

describe('process-rules', () => {
  describe('fechas del plan', () => {
    it('resultados entre la evaluación y 5 días hábiles; final no antes de la evaluación', () => {
      // 2026-12-18 es viernes: 5 hábiles después = viernes 2026-12-25.
      expect(errorFechasPlan('2026-12-18', '2026-12-18', '2026-12-25')).toBeNull();
      expect(errorFechasPlan('2026-12-18', undefined, '2026-12-28')).toMatch(/cinco días/);
      expect(errorFechasPlan('2026-12-18', undefined, '2026-12-17')).toMatch(/antes de la evaluación/);
      expect(errorFechasPlan('2026-12-18', '2026-12-17')).toMatch(/fecha final/);
      expect(errorFechasPlan(undefined, '2026-01-01', '2020-01-01')).toBeNull();
    });
  });
  describe('encuestas', () => {
    it('exige firma y rechaza fechas futuras', () => {
      expect(errorFirmaEncuesta(undefined, '2026-10-30', '2026-10-30')).toMatch(/Firma/);
      expect(errorFirmaEncuesta('texto', '2026-10-30', '2026-10-30')).toMatch(/Firma/);
      expect(errorFirmaEncuesta('data:image/png;base64,x', '2026-10-31', '2026-10-30')).toMatch(/futura/);
      expect(errorFirmaEncuesta('data:image/png;base64,x', '2026-10-30', '2026-10-30')).toBeNull();
    });
    it('al corregir conserva la versión anterior y apaga el permiso', () => {
      const primera = { responses: { q1: '1' }, fecha_respuesta: '2026-10-01', firma: 'a', history: [] };
      const segunda = aplicarCorreccion(primera, { responses: { q1: '4' }, fecha_respuesta: '2026-10-02', firma: 'b' }, 'u', 't1');
      expect(segunda.edit_enabled).toBe(false);
      expect(segunda.responses).toEqual({ q1: '4' });
      expect(segunda.history).toEqual([{ responses: { q1: '1' }, fecha_respuesta: '2026-10-01', firma: 'a', replaced_at: 't1', replaced_by: 'u' }]);
      const tercera = aplicarCorreccion(segunda, { responses: { q1: '3' }, fecha_respuesta: '2026-10-03', firma: 'c' }, 'u', 't2');
      expect(tercera.history).toHaveLength(2);
    });
  });

  describe('estados del proceso', () => {
    it('sigue el flujo normal', () => {
      const flujo = ['PREPARACION', 'DIAGNOSTICO', 'EVALUACION', 'DICTAMEN', 'RESULTADOS', 'TRAMITE', 'EMISION', 'CIERRE'];
      flujo.slice(1).forEach((to, i) => expect(canTransition(flujo[i], to)).toBe(true));
    });
    it('no permite saltar al trámite ni salir de un estado final', () => {
      expect(canTransition('EVALUACION', 'TRAMITE')).toBe(false);
      expect(canTransition('DICTAMEN', 'TRAMITE')).toBe(false);
      expect(canTransition('CIERRE', 'EVALUACION')).toBe(false);
      expect(canTransition('CANCELADO', 'PREPARACION')).toBe(false);
    });
    it('permite la reposición por un juicio no ratificado', () => {
      expect(canTransition('RESULTADOS', 'DIAGNOSTICO')).toBe(true);
      expect(canTransition('AUN_NO_COMPETENTE', 'DIAGNOSTICO')).toBe(true);
      expect(canTransition('TRAMITE', 'DIAGNOSTICO')).toBe(false);
    });
  });

  describe('trámite del certificado', () => {
    it('avanza de uno en uno', () => {
      expect(isNextTramite('pendiente', 'enviado_ece')).toBe(true);
      expect(isNextTramite('expedido', 'entregado')).toBe(true);
      expect(isNextTramite('enviado_ece', 'entregado')).toBe(false);
      expect(isNextTramite('entregado', 'expedido')).toBe(false);
      expect(isNextTramite('pendiente', 'pendiente')).toBe(false);
    });
  });

  describe('escala del diagnóstico', () => {
    it('usa los cortes del formato', () => {
      expect(nivelPorCalificacion(10).resultado).toBe('Excelente');
      expect(nivelPorCalificacion(9).carta).toBe('Favorable');
      expect(nivelPorCalificacion(8).carta).toBe('Suficiente');
      expect(nivelPorCalificacion(7).resultado).toBe('Se recomienda alineación');
      expect(nivelPorCalificacion(6).carta).toBe('Bajo');
      expect(nivelPorCalificacion(0).resultado).toBe('Se recomienda capacitación');
    });
    it('relaciona los dos nombres del mismo nivel', () => {
      expect(nivelPorResultado('Excelente')?.carta).toBe('Favorable');
      expect(nivelPorResultado('Bajo')?.resultado).toBe('Se recomienda capacitación');
      expect(nivelPorResultado('otro')).toBeNull();
    });
  });

  it('identifica las situaciones emergentes por su criterio', () => {
    expect(esSituacionEmergente('R1E1')).toBe(true);
    expect(esSituacionEmergente('D1E1')).toBe(false);
    expect(esSituacionEmergente(null)).toBe(false);
  });

  describe('juicio de competencia', () => {
    const base = [
      { criterio: 'D1E1', peso: 60, es_actitud_valor: false, respuesta: true as boolean | null },
      { criterio: 'C1E1', peso: 40, es_actitud_valor: false, respuesta: true as boolean | null },
      { criterio: 'AHV1E1', peso: 5, es_actitud_valor: true, respuesta: true as boolean | null },
    ];
    it('es competente con el mínimo y todos los criterios cubiertos', () => {
      const r = calcularJuicio(base, 95);
      expect(r.obtenido).toBe(100);
      expect(r.juicio).toBe('competente');
    });
    it('una actitud no cumplida resta su peso y deja su criterio sin cubrir', () => {
      const r = calcularJuicio([base[0], base[1], { ...base[2], respuesta: false }], 90);
      expect(r.obtenido).toBe(95);
      expect(r.sinCubrir).toEqual(['AHV1E1']);
      expect(r.juicio).toBe('aun_no_competente');
    });
    it('no alcanza con el puntaje si un criterio queda sin cubrir', () => {
      const r = calcularJuicio([...base, { criterio: 'P1E1', peso: 1, es_actitud_valor: false, respuesta: false }], 90);
      expect(r.sinCubrir).toEqual(['P1E1']);
      expect(r.juicio).toBe('aun_no_competente');
    });
    it('no sugiere juicio con reactivos pendientes o sin mínimo', () => {
      expect(calcularJuicio([{ ...base[0], respuesta: null }], 90).juicio).toBeNull();
      expect(calcularJuicio(base, null).juicio).toBeNull();
    });
  });
});

describe('accesoEtapa (modo grupo)', () => {
  it('Derechos y obligaciones siempre se ve', () => {
    expect(accesoEtapa('DERECHOS_OBLIGACIONES', true, [], false)).toBe(true);
  });
  it('con grupo manda solo lo del grupo, sin excepciones individuales', () => {
    expect(accesoEtapa('DIAGNOSTICO', true, ['DIAGNOSTICO'], false)).toBe(true);
    expect(accesoEtapa('DIAGNOSTICO', true, [], true)).toBe(false);
  });
  it('sin grupo cuenta el permiso del expediente', () => {
    expect(accesoEtapa('DIAGNOSTICO', false, ['DIAGNOSTICO'], false)).toBe(false);
    expect(accesoEtapa('DIAGNOSTICO', false, [], true)).toBe(true);
  });
});

describe('errorJuicioAntesDeEvaluacion (QA-0195)', () => {
  it('bloquea el juicio antes de la fecha acordada y lo permite ese día o después', () => {
    expect(errorJuicioAntesDeEvaluacion('2026-12-29', '2026-12-22')).toMatch(/29\/12\/2026/);
    expect(errorJuicioAntesDeEvaluacion('2026-12-22', '2026-12-22')).toBeNull();
    expect(errorJuicioAntesDeEvaluacion('2026-12-20T10:00:00Z', '2026-12-22')).toBeNull();
    expect(errorJuicioAntesDeEvaluacion(null, '2026-12-22')).toBeNull();
  });
});
