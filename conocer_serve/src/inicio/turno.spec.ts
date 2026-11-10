import { calcularTurno, DatosTurno, EtapaTurno, rutaDelCandidato } from './turno';

const datos = (extra: Partial<DatosTurno> = {}): DatosTurno => ({
  estadoProceso: 'PREPARACION',
  derechosAceptados: true,
  diagnostico: { modalidad: null, respuestasEnviadas: false, fotoSubida: false, firmaCandidato: false, resultado: null, decision: null },
  cartaFirmada: false,
  plan: null,
  evidencias: { porValidar: 0, productosFaltantes: 0, instrumentoConfigurado: true, reactivosFaltantes: 0 },
  precalificacion: false,
  juicio: null,
  resultados: { presentados: false, respondidos: false },
  dictamen: null,
  tramite: null,
  encuestaProcesoContestada: false,
  ...extra,
});

const etapa = (stage_code: string, stage_order: number, status: string, candidate_access: boolean): EtapaTurno =>
  ({ stage_code, stage_order, status, candidate_access });

describe('rutaDelCandidato', () => {
  it('marca hecha, en espera con quién actúa, y bloqueada con el motivo', () => {
    const etapas = [
      etapa('DERECHOS_OBLIGACIONES', 1, 'completed', true),
      etapa('DIAGNOSTICO', 2, 'in_progress', true),
      etapa('CARTA_COMPROMISO', 3, 'pending', false),
    ];
    const ruta = rutaDelCandidato(etapas, calcularTurno(etapas, datos()));
    expect(ruta.map((x) => x.estado)).toEqual(['hecha', 'en_espera', 'bloqueada']);
    expect(ruta[1].motivo).toBe('Ahora le toca a tu evaluador: elegir la modalidad del diagnóstico.');
    expect(ruta[2].motivo).toBe('Se abre cuando se complete «Diagnóstico».');
  });

  it('te toca cuando el paso es del candidato y bloqueada si aún no se la habilitan', () => {
    const abierta = [etapa('DERECHOS_OBLIGACIONES', 1, 'completed', true), etapa('CARTA_COMPROMISO', 2, 'pending', true)];
    expect(rutaDelCandidato(abierta, calcularTurno(abierta, datos()))[1])
      .toMatchObject({ estado: 'te_toca', motivo: 'Firma tu carta de solicitud de interés.' });

    const cerrada = [etapa('DERECHOS_OBLIGACIONES', 1, 'completed', true), etapa('CARTA_COMPROMISO', 2, 'pending', false)];
    expect(rutaDelCandidato(cerrada, calcularTurno(cerrada, datos()))[1])
      .toMatchObject({ estado: 'bloqueada', motivo: 'Se abre cuando tu evaluador te la habilite.' });
  });

  it('un proceso cancelado bloquea lo que falta', () => {
    const etapas = [etapa('DERECHOS_OBLIGACIONES', 1, 'completed', true), etapa('DIAGNOSTICO', 2, 'pending', true)];
    const ruta = rutaDelCandidato(etapas, calcularTurno(etapas, datos({ estadoProceso: 'CANCELADO' })));
    expect(ruta[1]).toMatchObject({ estado: 'bloqueada', motivo: 'Tu proceso fue cancelado.' });
  });
});
