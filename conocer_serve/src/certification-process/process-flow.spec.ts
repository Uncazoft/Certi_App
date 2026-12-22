import { ForbiddenException, HttpException } from '@nestjs/common';
import { FakeSupabase } from '../../test/fake-supabase';
import { CertificationProcessService } from './certification-process.service';
import { StagesService } from './stages.service';
import { DictamenService } from './dictamen.service';
import { CertificatesService } from '../certificates/certificates.service';
import { EvidencesService } from '../evidences/evidences.service';
import { SolicitudesService } from '../solicitudes/solicitudes.service';
import { ReportsService } from '../reports/reports.service';

/**
 * Simulación de la operación real: recorre el expediente de principio a fin con
 * los servicios reales sobre una base en memoria, con cada rol actuando en su turno.
 */
const FIRMA = 'data:image/png;base64,AAAA';
const FIRMA_CARTA = 'data:image/png;base64,BBBB';
const admin = { id: 'u-admin', role: 'ADMIN', email: 'admin@test' };
const superAdmin = { id: 'u-root', role: 'SUPER_ADMIN', email: 'root@test' };
const evaluador = { id: 'u-eval', role: 'EVALUADOR', email: 'eval@test' };
const otroEvaluador = { id: 'u-eval2', role: 'EVALUADOR', email: 'eval2@test' };
const candidato = { id: 'u-cand', role: 'CANDIDATO', email: 'cand@test' };
const otroCandidato = { id: 'u-cand2', role: 'CANDIDATO', email: 'cand2@test' };

const STAGES = [
  'DERECHOS_OBLIGACIONES', 'DIAGNOSTICO', 'CARTA_COMPROMISO', 'PREPARACION_EVALUACION', 'RECOPILACION_EVIDENCIAS',
  'EMISION_JUICIO', 'PRESENTACION_RESULTADOS', 'RATIFICACION_DICTAMEN', 'TRAMITE_CERTIFICADO', 'ENCUESTA_PROCESO_CERTIFICACION',
];
const encuesta = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`q${i + 1}`, '4']));
const archivo = { originalname: 'producto.pdf', buffer: Buffer.from('x'), mimetype: 'application/pdf', size: 1 } as Express.Multer.File;
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });

function montar() {
  const db = new FakeSupabase();
  const supabase = db as never;
  const audit = { log: jest.fn() } as never;
  const notifications = { notifyAdmins: jest.fn(), notifyUser: jest.fn() } as never;
  const certifications = {
    assertEvaluatorQualified: jest.fn(async (id: string) => {
      if (id !== otroEvaluador.id && id !== evaluador.id) throw new ForbiddenException('No calificado');
    }),
  };
  const solicitudes = new SolicitudesService(supabase, audit, {} as never);
  const processes = new CertificationProcessService(supabase, audit, {} as never, certifications as never, solicitudes);
  const stages = new StagesService(supabase, audit, processes, notifications);
  const dictamen = new DictamenService(supabase, audit, notifications, certifications as never, processes, stages);
  const certificates = new CertificatesService(supabase, audit, { get: () => 'http://localhost' } as never, processes, stages);
  const evidences = new EvidencesService(supabase, audit, processes, stages);

  const part = db.seed('participants', { full_name: 'Persona Candidata', email: candidato.email, user_id: candidato.id });
  db.seed('participants', { full_name: 'Otra Persona', email: otroCandidato.email, user_id: otroCandidato.id });
  const est = db.seed('estandares', { codigo: 'EC1268', nombre: 'Atención al usuario', puntaje_minimo: 10, retroalimentacion: { D1E1: 'Reforzar el saludo.' } });
  const guia = db.seed('guias_observacion', { estandar_id: est.id, titulo: 'Recibir', tipo: 'guia_observacion', vigente: true, orden: 1 });
  const lista = db.seed('guias_observacion', { estandar_id: est.id, titulo: 'Registro', tipo: 'lista_cotejo', producto: 'Registro', vigente: true, orden: 2 });
  const reactivos = [
    db.seed('reactivos', { guia_id: guia.id, codigo_reactivo: '1.1/2-D1E1', criterio: 'D1E1', descripcion: 'Saluda', peso: 6, es_actitud_valor: false, orden: 1 }),
    db.seed('reactivos', { guia_id: guia.id, codigo_reactivo: '2.1/1-AHV1E1', criterio: 'AHV1E1', descripcion: 'Amabilidad', peso: 2, es_actitud_valor: true, orden: 2 }),
    db.seed('reactivos', { guia_id: guia.id, codigo_reactivo: '3.1/1-R1E1', criterio: 'R1E1', descripcion: 'Usuario molesto', peso: 2, es_actitud_valor: false, orden: 3 }),
    db.seed('reactivos', { guia_id: lista.id, codigo_reactivo: '4.1/1-P1E1', criterio: 'P1E1', descripcion: 'Registro completo', peso: 4, es_actitud_valor: false, orden: 1 }),
  ];
  STAGES.forEach((code, i) => db.seed('certification_stage_catalog', { code, stage_order: i + 1, is_active: true }));
  db.seed('survey_definitions', { code: 'ENCUESTA_SATISFACCION', is_active: true, questions: Object.keys(encuesta(8)).map((key) => ({ key })) });
  db.seed('survey_definitions', { code: 'ENCUESTA_PROCESO_CERTIFICACION', is_active: true, questions: Object.keys(encuesta(9)).map((key) => ({ key })) });
  const app = db.seed('course_applications', { participant_id: part.id, estandar_id: est.id, status: 'aprobada' });
  const proc = db.seed('certification_processes', {
    folio: 'PROC-1', application_id: app.id, participant_id: part.id, estandar_id: est.id, course_id: 'c1', evaluator_id: evaluador.id, status: 'PREPARACION',
  });
  STAGES.forEach((stage_code) => db.seed('certification_process_stages', { process_id: proc.id, stage_code, status: 'pending', metadata: {} }));

  return { db, stages, dictamen, certificates, evidences, processes, id: proc.id, reactivos, lista, notifications };
}
type Ctx = ReturnType<typeof montar>;

const liberar = (c: Ctx, ...codes: string[]) => Promise.all(codes.map((code) => c.stages.enableStageForCandidate(c.id, code)));

async function diagnosticoConcluido(c: Ctx, result = 'Excelente', decision = 'participar') {
  await c.stages.startDiagnostic(c.id, { modality: 'presencial' }, evaluador);
  await liberar(c, 'DIAGNOSTICO');
  await c.stages.signPresencialDiagnostic(c.id, { signature: FIRMA }, candidato);
  await c.stages.saveDiagnostic(c.id, { result, data: { decision, evaluator_signature: FIRMA } }, evaluador);
  // La carta de diagnóstico lleva su propia firma (no la del examen).
  await c.stages.firmarDocumento(c.id, 'carta_diagnostico', FIRMA_CARTA, candidato);
}

async function hastaCartaFirmada(c: Ctx) {
  await c.stages.acceptRights(c.id, { accepted: true }, candidato);
  await diagnosticoConcluido(c);
  await liberar(c, 'CARTA_COMPROMISO');
  await c.stages.signCommitment(c.id, { signed: true, signature_path: FIRMA }, candidato);
}

const PLAN = {
  planned_start: '2026-09-01', planned_end: '2026-09-02', location: 'Módulo 1', submit: true,
  criteria: { actividades: [{ tipo: 'desempeno', descripcion: 'Recibir', fecha: '2026-09-01' }], evaluator_signature: FIRMA },
};

async function hastaPlanAcordado(c: Ctx) {
  await hastaCartaFirmada(c);
  await c.stages.savePlan(c.id, PLAN, evaluador);
  await c.stages.respondPlan(c.id, { accepted: true, firma: FIRMA }, candidato);
}

async function evaluar(c: Ctx, respuestas: (boolean | null)[]) {
  await c.stages.initInstrument(c.id, evaluador);
  await c.stages.bulkSaveReactivos(c.id, {
    records: c.reactivos.map((r, i) => ({ reactivo_id: r.id, respuesta: respuestas[i] })),
  }, evaluador);
}

async function hastaEvidenciasCerradas(c: Ctx, respuestas: (boolean | null)[] = [true, true, true, true]) {
  await hastaPlanAcordado(c);
  const ev = await c.evidences.upload(c.id, archivo, { evidence_type: 'producto', guia_id: c.lista.id }, candidato);
  await c.evidences.review(ev.id, { status: 'validada' }, evaluador);
  await evaluar(c, respuestas);
  await c.stages.completeEvidenceStage(c.id, evaluador);
}

async function hastaResultadosRespondidos(c: Ctx, result: 'competente' | 'aun_no_competente' = 'competente', respuestas?: (boolean | null)[]) {
  await hastaEvidenciasCerradas(c, respuestas);
  await c.stages.emitPrecalificacion(c.id, evaluador);
  await c.stages.emitJudgment(c.id, { result, evaluator_signature: FIRMA }, evaluador);
  await c.stages.presentResults(c.id, {}, evaluador);
  await c.stages.respondResults(c.id, { accepted: true, survey: encuesta(8), survey_firma: FIRMA, survey_fecha: hoy, firma_instrumento: FIRMA, firma_cedula: FIRMA }, candidato);
}

const estado = (c: Ctx) => c.db.one('certification_processes', { id: c.id })!.status;
const conflicto = expect.any(HttpException);

describe('Simulación del proceso de certificación', () => {
  it('recorre el expediente completo hasta el cierre', async () => {
    const c = montar();
    await hastaResultadosRespondidos(c);
    expect(estado(c)).toBe('RESULTADOS');
    await expect(c.dictamen.listPending(evaluador)).rejects.toBeInstanceOf(ForbiddenException);
    expect((await c.dictamen.listPending(admin)).map((p: { id: string }) => p.id)).toEqual([c.id]);

    await c.dictamen.decide(c.id, { decision: 'ratificado' }, admin);
    const request = await c.certificates.createRequest({ process_id: c.id }, admin);
    expect(estado(c)).toBe('TRAMITE');
    await c.certificates.setPreferences(request.id, { modalidad_entrega: 'digital', con_foto: true }, candidato);
    await c.certificates.reviewRequest(request.id, { approve: true }, admin);
    await c.certificates.updateTramite(request.id, { estado: 'solicitado_conocer' }, admin);
    await expect(c.certificates.updateTramite(request.id, { estado: 'expedido' }, admin)).rejects.toThrow(/folio/);
    await c.certificates.updateTramite(request.id, { estado: 'expedido', folio_oficial: 'CON-0001' }, admin);
    await c.certificates.updateTramite(request.id, { estado: 'entregado' }, admin);

    expect(estado(c)).toBe('EMISION');
    expect(c.db.rows('certificates')).toHaveLength(1);
    await c.stages.submitSurvey(c.id, { survey_code: 'ENCUESTA_PROCESO_CERTIFICACION', responses: encuesta(9), firma: FIRMA, fecha_respuesta: hoy }, candidato);
    expect(estado(c)).toBe('CIERRE');
    expect(c.db.one('course_applications', { status: 'completada' })).toBeDefined();

    // Corrección autorizada: funciona con el expediente cerrado y conserva la versión anterior.
    await expect(c.stages.correctSurvey(c.id, { responses: encuesta(9), fecha_respuesta: hoy, firma: FIRMA }, candidato)).rejects.toThrow(/autorizada/);
    await c.stages.allowSurveyCorrection(c.id, admin);
    await c.stages.correctSurvey(c.id, { responses: { ...encuesta(9), q1: '1' }, fecha_respuesta: hoy, firma: FIRMA }, candidato);
    const respuesta = c.db.rows('survey_responses').find((r) => r.responses.q1 === '1')!;
    expect(respuesta.history).toHaveLength(1);
    expect(respuesta.edit_enabled).toBe(false);
  });

  describe('orden de las etapas', () => {
    it('no aplica el diagnóstico antes de aceptar derechos y obligaciones', async () => {
      const c = montar();
      await expect(c.stages.startDiagnostic(c.id, { modality: 'presencial' }, evaluador)).rejects.toThrow(/derechos/i);
    });

    it('no envía el plan sin carta firmada', async () => {
      const c = montar();
      await c.stages.acceptRights(c.id, { accepted: true }, candidato);
      await diagnosticoConcluido(c);
      await expect(c.stages.savePlan(c.id, PLAN, evaluador)).rejects.toThrow(/carta/i);
    });

    it('no aplica el instrumento sin plan acordado (IEC, instrucción 2)', async () => {
      const c = montar();
      await hastaCartaFirmada(c);
      await c.stages.savePlan(c.id, PLAN, evaluador);
      await expect(c.stages.initInstrument(c.id, evaluador)).rejects.toThrow(/plan/i);
      await expect(c.stages.bulkSaveReactivos(c.id, { records: [{ reactivo_id: c.reactivos[0].id, respuesta: true }] }, evaluador)).rejects.toThrow(/plan/i);
    });

    it('no emite juicio sin pre-calificación', async () => {
      const c = montar();
      await hastaPlanAcordado(c);
      await expect(c.stages.emitJudgment(c.id, { result: 'aun_no_competente' }, evaluador)).rejects.toThrow(/pre-calificación/i);
    });

    it('un administrador no aprueba el plan en lugar del candidato', async () => {
      const c = montar();
      await hastaCartaFirmada(c);
      await c.stages.savePlan(c.id, PLAN, evaluador);
      await expect(c.stages.reviewPlan(c.id, { approve: true }, admin)).rejects.toThrow(/candidato/i);
    });

    it('un producto solo con entregas rechazadas no cuenta como entregado', async () => {
      const c = montar();
      await hastaPlanAcordado(c);
      const ev = await c.evidences.upload(c.id, archivo, { evidence_type: 'producto', guia_id: c.lista.id }, candidato);
      await c.evidences.review(ev.id, { status: 'rechazada' }, evaluador);
      await evaluar(c, [true, true, true, true]);
      await expect(c.stages.completeEvidenceStage(c.id, evaluador)).rejects.toThrow(/Faltan productos/);
    });

    it('libera al candidato lo que le toca: evidencias al acordar y resultados al presentar', async () => {
      const c = montar();
      await hastaPlanAcordado(c);
      expect(c.db.one('certification_process_stages', { process_id: c.id, stage_code: 'RECOPILACION_EVIDENCIAS' })!.metadata.candidate_enabled).toBe(true);
    });
  });

  describe('operaciones repetidas no alteran lo ya registrado', () => {
    it('la carta firmada no se vuelve a firmar ni se revoca', async () => {
      const c = montar();
      await hastaCartaFirmada(c);
      await expect(c.stages.signCommitment(c.id, { signed: false }, candidato)).rejects.toEqual(conflicto);
      expect(c.db.one('commitment_letters', { process_id: c.id })!.signed).toBe(true);
    });

    it('los derechos aceptados no se revierten', async () => {
      const c = montar();
      await c.stages.acceptRights(c.id, { accepted: true }, candidato);
      await expect(c.stages.acceptRights(c.id, { accepted: false }, candidato)).rejects.toEqual(conflicto);
      expect(c.db.one('process_rights_obligations', { process_id: c.id })!.accepted).toBe(true);
    });

    it('el diagnóstico concluido no se reescribe', async () => {
      const c = montar();
      await hastaCartaFirmada(c);
      await expect(c.stages.saveDiagnostic(c.id, { result: 'Se recomienda capacitación', data: { decision: 'participar' } }, evaluador)).rejects.toEqual(conflicto);
      expect(c.db.one('diagnostics', { process_id: c.id })!.result).toBe('Excelente');
    });

    it('el evaluador puede actualizar la decisión de quien pidió curso-taller y luego vuelve', async () => {
      const c = montar();
      await c.stages.acceptRights(c.id, { accepted: true }, candidato);
      await diagnosticoConcluido(c, 'Se recomienda capacitación', 'curso_taller');
      await liberar(c, 'CARTA_COMPROMISO');
      await expect(c.stages.signCommitment(c.id, { signed: true, signature_path: FIRMA }, candidato)).rejects.toThrow(/curso-taller/);
      await c.stages.saveDiagnostic(c.id, { result: 'Se recomienda capacitación', data: { decision: 'participar' } }, evaluador);
      // Cambió la decisión: la carta de diagnóstico dice otra cosa y se vuelve a firmar.
      expect(await c.stages.firmasPendientes(c.id, candidato)).toContain('carta_diagnostico');
      await expect(c.stages.signCommitment(c.id, { signed: true, signature_path: FIRMA }, candidato)).rejects.toThrow(/carta de diagnóstico/);
      await c.stages.firmarDocumento(c.id, 'carta_diagnostico', FIRMA_CARTA, candidato);
      await c.stages.signCommitment(c.id, { signed: true, signature_path: FIRMA }, candidato);
      expect(c.db.one('commitment_letters', { process_id: c.id })!.signed).toBe(true);
    });

    it('la carta de diagnóstico se firma aparte: no toma la firma del examen', async () => {
      const c = montar();
      await c.stages.acceptRights(c.id, { accepted: true }, candidato);
      await c.stages.startDiagnostic(c.id, { modality: 'presencial' }, evaluador);
      await liberar(c, 'DIAGNOSTICO');
      await c.stages.signPresencialDiagnostic(c.id, { signature: FIRMA }, candidato);
      await c.stages.saveDiagnostic(c.id, { result: 'Excelente', data: { decision: 'participar', evaluator_signature: FIRMA } }, evaluador);
      expect(await c.stages.firmasPendientes(c.id, candidato)).toEqual(['carta_diagnostico']);
      await liberar(c, 'CARTA_COMPROMISO');
      await expect(c.stages.signCommitment(c.id, { signed: true, signature_path: FIRMA }, candidato)).rejects.toThrow(/carta de diagnóstico/);
      // El evaluador no puede poner esa firma por el candidato.
      await c.stages.saveDiagnostic(c.id, { result: 'Excelente', data: { decision: 'participar', firma_candidato_carta: { trazo: FIRMA } } }, evaluador).catch(() => undefined);
      expect(c.db.one('diagnostics', { process_id: c.id })!.data.firma_candidato_carta).toBeUndefined();
      await c.stages.firmarDocumento(c.id, 'carta_diagnostico', FIRMA_CARTA, candidato);
      expect(c.db.one('diagnostics', { process_id: c.id })!.data.firma_candidato_carta.trazo).toBe(FIRMA_CARTA);
      expect(await c.stages.firmasPendientes(c.id, candidato)).toEqual([]);
    });

    it('el plan acordado no lo cambia el evaluador; el administrador reprograma con historial', async () => {
      const c = montar();
      await hastaPlanAcordado(c);
      await expect(c.stages.savePlan(c.id, { ...PLAN, location: 'Otro' }, evaluador)).rejects.toEqual(conflicto);
      expect(c.db.one('evaluation_plans', { process_id: c.id })!.status).toBe('aprobado');

      await c.stages.savePlan(c.id, { ...PLAN, location: 'Otro' }, admin);
      const plan = c.db.one('evaluation_plans', { process_id: c.id })!;
      expect(plan.status).toBe('propuesto');
      expect(plan.criteria.reprogramaciones).toHaveLength(1);
      expect(plan.criteria.reprogramaciones[0].location).toBe('Módulo 1');
    });

    it('el juicio emitido no se reemite y el instrumento queda congelado', async () => {
      const c = montar();
      await hastaEvidenciasCerradas(c);
      await c.stages.emitPrecalificacion(c.id, evaluador);
      await c.stages.emitJudgment(c.id, { result: 'competente' }, evaluador);
      await expect(c.stages.emitJudgment(c.id, { result: 'competente', observations: 'otra' }, evaluador)).rejects.toEqual(conflicto);
      await expect(c.stages.bulkSaveReactivos(c.id, { records: [{ reactivo_id: c.reactivos[0].id, respuesta: false }] }, evaluador)).rejects.toEqual(conflicto);
      expect(c.db.one('evaluation_reactivos', { reactivo_id: c.reactivos[0].id })!.respuesta).toBe(true);
    });

    it('volver a presentar no borra la conformidad del candidato', async () => {
      const c = montar();
      await hastaResultadosRespondidos(c);
      await expect(c.stages.presentResults(c.id, {}, evaluador)).rejects.toEqual(conflicto);
      expect(c.db.one('results_presentations', { process_id: c.id })!.participant_accepted).toBe(true);
    });

    it('no hay evidencias nuevas con la recopilación cerrada', async () => {
      const c = montar();
      await hastaEvidenciasCerradas(c);
      await expect(c.evidences.upload(c.id, archivo, { evidence_type: 'historica' }, evaluador)).rejects.toThrow(/cerr/);
    });
  });

  describe('juicio según la regla del IEC', () => {
    it('no declara todavía no competente a quien cumple la regla', async () => {
      const c = montar();
      await hastaEvidenciasCerradas(c);
      await c.stages.emitPrecalificacion(c.id, evaluador);
      await expect(c.stages.emitJudgment(c.id, { result: 'aun_no_competente' }, evaluador)).rejects.toThrow(/instrumento/);
    });

    it('todavía no competente: se ratifica y no procede el trámite', async () => {
      const c = montar();
      await hastaResultadosRespondidos(c, 'aun_no_competente', [false, false, true, true]);
      expect(estado(c)).toBe('AUN_NO_COMPETENTE');
      await c.dictamen.decide(c.id, { decision: 'ratificado' }, admin);
      await expect(c.certificates.createRequest({ process_id: c.id }, admin)).rejects.toThrow(/competente/);
    });
  });

  describe('excepciones', () => {
    it('sin ratificar: repone con otro evaluador, conserva lo anterior y reinicia', async () => {
      const c = montar();
      await hastaResultadosRespondidos(c);
      await expect(c.dictamen.decide(c.id, { decision: 'no_ratificado' }, admin)).rejects.toThrow(/por qué/);
      await c.dictamen.decide(c.id, { decision: 'no_ratificado', notas: 'No se apegó' }, admin);
      await expect(c.certificates.createRequest({ process_id: c.id }, admin)).rejects.toThrow(/ratificado/);
      await expect(c.dictamen.reponer(c.id, { evaluator_id: evaluador.id }, admin)).rejects.toThrow(/distinto/);

      await c.dictamen.reponer(c.id, { evaluator_id: otroEvaluador.id }, admin);
      expect(estado(c)).toBe('DIAGNOSTICO');
      expect(c.db.rows('process_judgments')).toHaveLength(0);
      expect(c.db.rows('survey_responses')).toHaveLength(0);
      const dictamen = c.db.rows('process_dictamenes')[0];
      expect(dictamen.vigente).toBe(false);
      expect(dictamen.snapshot.process_judgments).toHaveLength(1);
      expect(dictamen.snapshot.survey_responses).toHaveLength(1);
      await expect(c.processes.getProcessForActor(c.id, evaluador)).rejects.toBeInstanceOf(ForbiddenException);

      // El evaluador nuevo retoma: el candidato ya no vuelve a firmar la carta.
      await c.stages.savePlan(c.id, PLAN, otroEvaluador);
      await c.stages.respondPlan(c.id, { accepted: true, firma: FIRMA }, candidato);
      expect(estado(c)).toBe('EVALUACION');
    });

    it('también un super administrador ratifica', async () => {
      const c = montar();
      await hastaResultadosRespondidos(c);
      await c.dictamen.decide(c.id, { decision: 'ratificado' }, superAdmin);
      expect(c.db.rows('process_dictamenes')[0].decided_by).toBe(superAdmin.id);
    });

    it('trámite rechazado se puede volver a iniciar', async () => {
      const c = montar();
      await hastaResultadosRespondidos(c);
      await c.dictamen.decide(c.id, { decision: 'ratificado' }, admin);
      const request = await c.certificates.createRequest({ process_id: c.id }, admin);
      await c.certificates.reviewRequest(request.id, { approve: false, notes: 'Falta foto' }, admin);
      const nuevo = await c.certificates.createRequest({ process_id: c.id }, admin);
      expect(nuevo.status).toBe('pendiente');
      expect(c.db.rows('certificate_requests')).toHaveLength(1);
    });

    it('un expediente cancelado no admite más actividad', async () => {
      const c = montar();
      await hastaCartaFirmada(c);
      await c.processes.cancelProcess(c.id, admin);
      await expect(c.stages.savePlan(c.id, PLAN, evaluador)).rejects.toThrow(/cancelado|cerrado/i);
      await expect(c.evidences.upload(c.id, archivo, { evidence_type: 'historica' }, candidato)).rejects.toThrow(/cancelado|cerrado/i);
    });

    it('la entrega es reintentable si falla la constancia', async () => {
      const c = montar();
      await hastaResultadosRespondidos(c);
      await c.dictamen.decide(c.id, { decision: 'ratificado' }, admin);
      const request = await c.certificates.createRequest({ process_id: c.id }, admin);
      await c.certificates.reviewRequest(request.id, { approve: true }, admin);
      await c.certificates.updateTramite(request.id, { estado: 'solicitado_conocer' }, admin);
      await c.certificates.updateTramite(request.id, { estado: 'expedido', folio_oficial: 'C-0001' }, admin);

      const realFrom = c.db.admin.from;
      const spy = jest.spyOn(c.db, 'admin', 'get').mockImplementation(() => ({
        ...new FakeSupabase().admin,
        from: (t: string) => {
          if (t === 'certificates') throw new Error('Fallo de red');
          return realFrom(t);
        },
      }) as never);
      await expect(c.certificates.updateTramite(request.id, { estado: 'entregado' }, admin)).rejects.toThrow();
      spy.mockRestore();

      expect(c.db.one('certificate_requests', { id: request.id })!.tramite_estado).toBe('expedido');
      await c.certificates.updateTramite(request.id, { estado: 'entregado' }, admin);
      expect(c.db.rows('certificates')).toHaveLength(1);
    });
  });

  describe('firma en papel', () => {
    const escaneo = async (c: Ctx) => (await c.evidences.upload(c.id, archivo, { evidence_type: 'documento_firmado' }, evaluador)).id;

    it('el evaluador registra derechos, carta y plan con el escaneo', async () => {
      const c = montar();
      await c.stages.registerPaperSignature(c.id, { documento: 'derechos', evidence_id: await escaneo(c) }, evaluador);
      await c.stages.startDiagnostic(c.id, { modality: 'presencial' }, evaluador);
      await expect(c.stages.registerPaperSignature(c.id, { documento: 'carta', evidence_id: await escaneo(c) }, evaluador)).rejects.toThrow(/diagn/);
      await expect(c.stages.saveDiagnostic(c.id, { result: 'Excelente', data: { decision: 'participar', evaluator_signature: FIRMA } }, evaluador)).rejects.toThrow(/firma del candidato/);
      await c.stages.registerPaperSignature(c.id, { documento: 'diagnostico', evidence_id: await escaneo(c) }, evaluador);
      await c.stages.saveDiagnostic(c.id, { result: 'Excelente', data: { decision: 'participar', evaluator_signature: FIRMA } }, evaluador);
      await c.stages.registerPaperSignature(c.id, { documento: 'carta', evidence_id: await escaneo(c) }, evaluador);
      await c.stages.savePlan(c.id, PLAN, evaluador);
      await c.stages.registerPaperSignature(c.id, { documento: 'plan', evidence_id: await escaneo(c) }, evaluador);
      expect(estado(c)).toBe('EVALUACION');
      expect(c.db.one('evaluation_plans', { process_id: c.id })!.status).toBe('aprobado');
    });

    it('exige el escaneo y no lo sube el candidato', async () => {
      const c = montar();
      await expect(c.stages.registerPaperSignature(c.id, { documento: 'derechos', evidence_id: 'no-existe' }, evaluador)).rejects.toThrow(/escaneo/);
      await expect(c.evidences.upload(c.id, archivo, { evidence_type: 'documento_firmado' }, candidato)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.registerPaperSignature(c.id, { documento: 'derechos', evidence_id: 'x' }, candidato)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  it('los indicadores reflejan el expediente recorrido', async () => {
    const c = montar();
    await hastaResultadosRespondidos(c);
    c.db.seed('users', { full_name: 'Persona Candidata', role: 'CANDIDATO', is_active: true });
    c.db.seed('users', { id: evaluador.id, full_name: 'Evaluador', role: 'EVALUADOR', is_active: true });
    const reportes = new ReportsService(c.db as never, { log: jest.fn() } as never);
    await expect(reportes.summary(evaluador)).rejects.toBeInstanceOf(ForbiddenException);
    const r = await reportes.summary(admin);
    expect(r).toMatchObject({ candidatos_registrados: 1, competentes: 1, todavia_no_competentes: 0, procesos: { pendientes: 1, concluidos: 0 } });
    expect(r.encuestas).toMatchObject({ recibidas: 1, promedio_general: 4 });
    expect(r.expedientes_incompletos[0].faltantes).toEqual(['INE sin validar', 'CURP sin validar', 'Fotografía sin validar']);
    expect(r.evaluadores[0]).toMatchObject({ candidatos: 1, procesos_activos: 1, documentos_pendientes: 8 });
    expect(await reportes.processesCsv(admin)).toContain('PROC-1');
    const respaldo = await reportes.backup(c.id, admin);
    expect(respaldo.archivos).toHaveLength(1);
    expect(respaldo.registros['process_judgments']).toHaveLength(1);
  });

  describe('permisos', () => {
    it('cada quien actúa solo en lo suyo', async () => {
      const c = montar();
      await expect(c.stages.acceptRights(c.id, { accepted: true }, otroCandidato)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.startDiagnostic(c.id, { modality: 'presencial' }, otroEvaluador)).rejects.toBeInstanceOf(ForbiddenException);
      await hastaResultadosRespondidos(c);
      await expect(c.dictamen.decide(c.id, { decision: 'ratificado' }, evaluador)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.dictamen.decide(c.id, { decision: 'ratificado' }, candidato)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.getSurveyResponses(c.id, evaluador)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.allowSurveyCorrection(c.id, evaluador)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.emitJudgment(c.id, { result: 'competente' }, superAdmin)).rejects.toBeInstanceOf(ForbiddenException);
      await c.dictamen.decide(c.id, { decision: 'ratificado' }, admin);
      await expect(c.certificates.createRequest({ process_id: c.id }, evaluador)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('derechos y obligaciones', () => {
    it('entrega el texto y guarda la versión aceptada', async () => {
      const c = montar();
      const { documento } = await c.stages.getRights(c.id, candidato);
      expect(documento.derechos.length).toBeGreaterThan(5);
      await c.stages.acceptRights(c.id, { accepted: true }, candidato);
      expect(c.db.one('process_rights_obligations', { process_id: c.id })!.content.version).toBe(documento.version);
    });
  });

  describe('firmas del diagnóstico', () => {
    const preparar = async () => {
      const c = montar();
      await c.stages.acceptRights(c.id, { accepted: true }, candidato);
      return c;
    };

    it('presencial: no concluye sin la firma del candidato ni la del evaluador', async () => {
      const c = await preparar();
      await c.stages.startDiagnostic(c.id, { modality: 'presencial' }, evaluador);
      await liberar(c, 'DIAGNOSTICO');
      const datos = { result: 'Excelente', data: { decision: 'participar', evaluator_signature: FIRMA } };
      await expect(c.stages.saveDiagnostic(c.id, datos, evaluador)).rejects.toThrow(/firma del candidato/);
      await expect(c.stages.signPresencialDiagnostic(c.id, { signature: 'no-es-firma' }, candidato)).rejects.toEqual(conflicto);
      await c.stages.signPresencialDiagnostic(c.id, { signature: FIRMA }, candidato);
      await expect(c.stages.saveDiagnostic(c.id, { result: 'Excelente', data: { decision: 'participar' } }, evaluador)).rejects.toThrow(/Firma el diagnóstico/);
      await c.stages.saveDiagnostic(c.id, datos, evaluador);
      expect(c.db.one('diagnostics', { process_id: c.id })!.data.candidate_signature).toBe(FIRMA);
    });

    it('en línea: el candidato no envía sin firma y el evaluador no reemplaza su firma', async () => {
      const c = await preparar();
      c.db.seed('diagnostic_questions', { estandar_id: c.db.rows('estandares')[0].id, type: 'abierta', points: 1, order_index: 1, prompt: 'P' });
      await c.stages.startDiagnostic(c.id, { modality: 'en_linea' }, evaluador);
      await liberar(c, 'DIAGNOSTICO');
      await expect(c.stages.submitDiagnosticAnswers(c.id, { answers: [] }, candidato)).rejects.toThrow(/firma/);
      await c.stages.submitDiagnosticAnswers(c.id, { answers: [], candidate_signature: FIRMA }, candidato);
      await c.stages.saveDiagnostic(c.id, { result: 'Excelente', data: { decision: 'participar', evaluator_signature: FIRMA, candidate_signature: 'data:image/otra' } }, evaluador);
      expect(c.db.one('diagnostics', { process_id: c.id })!.data.candidate_signature).toBe(FIRMA);
    });

    it('un diagnóstico ya concluido sin firmas puede actualizar la decisión', async () => {
      const c = await preparar();
      c.db.seed('diagnostics', { process_id: c.id, result: 'Excelente', data: { modality: 'presencial', decision: 'curso_taller' } });
      await c.stages.saveDiagnostic(c.id, { result: 'Excelente', data: { decision: 'participar' } }, evaluador);
      expect(c.db.one('diagnostics', { process_id: c.id })!.data.decision).toBe('participar');
    });
  });

  describe('guardado por reactivo', () => {
    const listo = async () => {
      const c = montar();
      await hastaPlanAcordado(c);
      await c.stages.initInstrument(c.id, evaluador);
      return c;
    };
    const fila = (c: Ctx, i: number) => c.db.one('evaluation_reactivos', { process_id: c.id, reactivo_id: c.reactivos[i].id })!;

    it('guarda un reactivo sin borrar lo que no recibe', async () => {
      const c = await listo();
      await c.stages.saveReactivo(c.id, { reactivo_id: c.reactivos[0].id, respuesta: true }, evaluador);
      await c.stages.saveReactivo(c.id, { reactivo_id: c.reactivos[0].id, observaciones: 'Saludó bien' }, evaluador);
      expect(fila(c, 0).respuesta).toBe(true);
      expect(fila(c, 0).observaciones).toBe('Saludó bien');
      expect(fila(c, 0).evaluated_by).toBe(evaluador.id);
      expect(fila(c, 1).respuesta).toBeNull();
    });

    it('respeta permisos, reactivo del expediente y evaluación abierta', async () => {
      const c = await listo();
      const dto = { reactivo_id: c.reactivos[0].id, respuesta: true };
      await expect(c.stages.saveReactivo(c.id, dto, candidato)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.saveReactivo(c.id, dto, otroEvaluador)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.saveReactivo(c.id, { reactivo_id: 'ajeno', respuesta: true }, evaluador)).rejects.toThrow(/no pertenece/);
      await expect(c.stages.getInstrument(c.id, candidato)).rejects.toBeInstanceOf(ForbiddenException);

      const cerrado = montar();
      await hastaEvidenciasCerradas(cerrado);
      // Cerrar la recopilación ya no bloquea el instrumento; la pre-calificación sí.
      await cerrado.stages.saveReactivo(cerrado.id, { reactivo_id: cerrado.reactivos[0].id, respuesta: true }, evaluador);
      await cerrado.stages.emitPrecalificacion(cerrado.id, evaluador);
      await expect(cerrado.stages.saveReactivo(cerrado.id, { reactivo_id: cerrado.reactivos[0].id, respuesta: false }, evaluador)).rejects.toThrow(/pre-calificación/);
    });

    it('no se guarda antes de acordar el plan', async () => {
      const c = montar();
      await hastaCartaFirmada(c);
      await expect(c.stages.saveReactivo(c.id, { reactivo_id: c.reactivos[0].id, respuesta: true }, evaluador)).rejects.toThrow(/plan/i);
    });
  });

  describe('pre-calificación', () => {
    const corregir = (c: Ctx, respuesta: boolean, motivo = 'Revisé la evidencia otra vez') =>
      c.stages.corregirReactivo(c.id, { reactivo_id: c.reactivos[0].id, respuesta, motivo }, evaluador);

    it('no hay juicio sin pre-calificación ni pre-calificación con el instrumento incompleto', async () => {
      const abierto = montar();
      await hastaPlanAcordado(abierto);
      await expect(abierto.stages.emitPrecalificacion(abierto.id, evaluador)).rejects.toThrow(/reactivos|instrumento/i);

      const c = montar();
      await hastaEvidenciasCerradas(c);
      await expect(c.stages.emitJudgment(c.id, { result: 'competente' }, evaluador)).rejects.toThrow(/pre-calificación/);
      await expect(corregir(c, false)).rejects.toThrow(/pre-calificación/);
      await c.stages.emitPrecalificacion(c.id, evaluador);
      await expect(c.stages.emitPrecalificacion(c.id, evaluador)).rejects.toEqual(conflicto);
    });

    it('solo el evaluador asignado la emite y el candidato no la ve', async () => {
      const c = montar();
      await hastaEvidenciasCerradas(c);
      await expect(c.stages.emitPrecalificacion(c.id, admin)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.emitPrecalificacion(c.id, otroEvaluador)).rejects.toBeInstanceOf(ForbiddenException);
      await c.stages.emitPrecalificacion(c.id, evaluador);
      await expect(c.stages.getPrecalificacion(c.id, candidato)).rejects.toBeInstanceOf(ForbiddenException);
      expect((await c.stages.getPrecalificacion(c.id, admin))!.puntaje_obtenido).toBe(12);
    });

    it('la corrección exige motivo, deja historial y cambia el juicio definitivo', async () => {
      const c = montar();
      await hastaEvidenciasCerradas(c);
      const precal = await c.stages.emitPrecalificacion(c.id, evaluador);
      expect(precal.juicio_sugerido).toBe('competente');

      await expect(corregir(c, false, ' no ')).rejects.toThrow(/motivo/);
      await expect(corregir(c, true)).rejects.toThrow(/no cambia/);
      const corregida = await corregir(c, false);
      expect(corregida.correcciones).toHaveLength(1);
      expect(corregida.correcciones[0]).toMatchObject({ motivo: 'Revisé la evidencia otra vez', corrected_by: evaluador.id });
      expect(corregida.correcciones[0].antes.respuesta).toBe(true);
      expect(corregida.correcciones[0].despues.respuesta).toBe(false);
      // La copia original no cambia y el juicio ya sigue al instrumento corregido.
      expect(corregida.data.reactivos[0].respuesta).toBe(true);
      await expect(c.stages.emitJudgment(c.id, { result: 'competente' }, evaluador)).rejects.toThrow(/instrumento/);
      await c.stages.emitJudgment(c.id, { result: 'aun_no_competente' }, evaluador);
      await expect(corregir(c, true)).rejects.toThrow(/ya se emitió/);
    });

    it('fuera de la corrección el instrumento sigue cerrado', async () => {
      const c = montar();
      await hastaEvidenciasCerradas(c);
      await c.stages.emitPrecalificacion(c.id, evaluador);
      await expect(c.stages.bulkSaveReactivos(c.id, { records: [{ reactivo_id: c.reactivos[0].id, respuesta: false }] }, evaluador)).rejects.toEqual(conflicto);
    });

    it('la reposición la reinicia y conserva la anterior en el dictamen', async () => {
      const c = montar();
      await hastaResultadosRespondidos(c);
      await c.dictamen.decide(c.id, { decision: 'no_ratificado', notas: 'Revisar' }, admin);
      await c.dictamen.reponer(c.id, { evaluator_id: otroEvaluador.id }, admin);
      expect(c.db.rows('process_precalificaciones')).toHaveLength(0);
      expect(c.db.rows('process_dictamenes')[0].snapshot.process_precalificaciones).toHaveLength(1);
    });
  });

  describe('documentos del candidato', () => {
    it('el evaluador del expediente los consulta y queda registrado', async () => {
      const c = montar();
      const participante = c.db.rows('participants')[0];
      c.db.seed('documents', { participant_id: participante.id, type: 'INE', file_name: 'ine.pdf', status: 'pending' });
      c.db.seed('documents', { participant_id: c.db.rows('participants')[1].id, type: 'INE', file_name: 'ajeno.pdf', status: 'pending' });
      c.db.seed('fichas_registro', { user_id: candidato.id, estandar_id: c.db.rows('estandares')[0].id, status: 'validada' });

      const archivos = await c.stages.getCandidateFiles(c.id, evaluador);
      expect(archivos.documentos.map((d: { file_name: string }) => d.file_name)).toEqual(['ine.pdf']);
      expect(archivos.ficha).toBeTruthy();
      await expect(c.stages.getCandidateFiles(c.id, otroEvaluador)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.getCandidateFiles(c.id, candidato)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('baterías', () => {
    const preguntas = [
      { orden: 1, enunciado: '¿Uno?', opciones: [{ id: 'a', texto: 'A' }, { id: 'b', texto: 'B' }], correcta: 'b' },
      { orden: 2, enunciado: '¿Dos?', opciones: [{ id: 'a', texto: 'A' }, { id: 'b', texto: 'B' }], correcta: 'a' },
    ];
    const conBateria = async () => {
      const c = montar();
      const r = c.reactivos[2];
      for (const p of preguntas) c.db.seed('reactivo_preguntas', { reactivo_id: r.id, ...p });
      await hastaPlanAcordado(c);
      await c.stages.initInstrument(c.id, evaluador);
      return { c, r };
    };

    it('cuenta aciertos sin marcar el reactivo: decide el evaluador', async () => {
      const { c, r } = await conBateria();
      const b = await c.stages.saveBateria(c.id, r.id, { respuestas: { 1: 'b', 2: 'b' } }, evaluador);
      expect(b).toMatchObject({ aciertos: 1, total: 2 });
      expect(c.db.one('evaluation_reactivos', { reactivo_id: r.id })!.respuesta).toBeNull();
      await expect(c.stages.saveBateria(c.id, r.id, { respuestas: { 1: 'z' } }, evaluador)).rejects.toThrow(/no válida/);
      await expect(c.stages.saveBateria(c.id, c.reactivos[0].id, { respuestas: {} }, evaluador)).rejects.toThrow(/no tiene batería/);
    });

    it('las respuestas correctas no llegan al candidato', async () => {
      const { c, r } = await conBateria();
      await expect(c.stages.getBateria(c.id, r.id, candidato)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.saveBateria(c.id, r.id, { respuestas: {} }, candidato)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.stages.getInstrument(c.id, candidato)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('un expediente iniciado conserva sus preguntas aunque cambie el banco', async () => {
      const { c, r } = await conBateria();
      c.db.tables['reactivo_preguntas'] = [];
      c.db.seed('reactivo_preguntas', { reactivo_id: r.id, orden: 1, enunciado: 'Nueva', opciones: preguntas[0].opciones, correcta: 'a' });
      const b = await c.stages.getBateria(c.id, r.id, evaluador);
      expect(b.preguntas.map((p: { enunciado: string }) => p.enunciado)).toEqual(['¿Uno?', '¿Dos?']);
      const filas = await c.stages.getInstrument(c.id, evaluador);
      expect(filas.find((f) => f.reactivo_id === r.id)!.bateria_total).toBe(2);
    });
  });
});
