// ============================================================
// pdf/pdf.controller.ts
// GET  /api/pdf/ficha-registro/:fichaId → PDF de una ficha de registro
//   (dueño de la ficha o admin)
// ============================================================

import { dispositionPdf, nombreArchivoPdf } from './nombre-archivo';
import {
  Controller,
  Get,
  Param,
  Req,
  Res,
  UseGuards,
  HttpStatus,
  NotFoundException,
  ForbiddenException,
  ParseUUIDPipe,
} from '@nestjs/common';
import type { Response, Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PdfService } from './pdf.service';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { calcularJuicio, criterioDe, nivelPorResultado } from '../certification-process/process-rules';
import {
  cartaDiagnosticoTemplate, cartaInteresTemplate, cedulaEvaluacionTemplate, constanciaParticipacionTemplate, encuestaTemplate,
  instrumentoEvaluacionTemplate, InstrumentoGrupo, planEvaluacionTemplate,
} from './formatos.template';
import { ADMIN_ROLES } from '../common/roles';

interface AuthReq extends Request {
  user: { id: string; role: string };
}


interface ProcesoPdf {
  participant_id: string;
  estandar_id: string;
  evaluator_id: string;
  estandares: { codigo: string; nombre: string; puntaje_minimo: number | null } | null;
  participants: { full_name: string; user_id: string } | null;
  users: { full_name: string } | null;
}

/** Trazo de la firma propia de un documento (nunca la de otro documento). */
const trazoDe = (f: { trazo?: string } | null | undefined): string | null => f?.trazo ?? null;

@Controller('pdf')
export class PdfController {
  constructor(
    private readonly pdfSvc: PdfService,
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  /** El evaluador ve la ficha solo si evalúa a esa persona en ese estándar. */
  private async evaluaEstaFicha(user: { id: string; role: string }, candidatoUserId: string, estandarId: string) {
    if (user.role !== 'EVALUADOR') return false;
    const { data: participantes } = await this.supabase.admin
      .from('participants').select('id').eq('user_id', candidatoUserId);
    const ids = (participantes ?? []).map((p: { id: string }) => p.id);
    if (!ids.length) return false;
    const { data } = await this.supabase.admin
      .from('certification_processes').select('id')
      .in('participant_id', ids).eq('estandar_id', estandarId).eq('evaluator_id', user.id).neq('status', 'CANCELADO').limit(1);
    return !!data?.length;
  }

  // ── PDF de una ficha de registro (dueño, admin o evaluador del expediente) ──
  @Get('ficha-registro/:fichaId')
  @UseGuards(JwtAuthGuard)
  async getFichaPdf(
    @Param('fichaId', ParseUUIDPipe) fichaId: string,
    @Req() req: AuthReq,
    @Res() res: Response,
  ) {
    const { data: ficha, error } = await this.supabase.admin
      .from('fichas_registro')
      .select('user_id, estandar_id, estandar_codigo, estandar_nombre, form_data, submitted_at, users!user_id ( full_name )')
      .eq('id', fichaId)
      .single<{
        user_id: string;
        estandar_id: string;
        estandar_codigo: string;
        estandar_nombre: string;
        form_data: Record<string, any> | null;
        submitted_at: string | null;
        users: { full_name: string } | null;
      }>();

    if (error || !ficha) {
      throw new NotFoundException('Ficha de registro no encontrada.');
    }

    if (
      ficha.user_id !== req.user.id && !ADMIN_ROLES.includes(req.user.role)
      && !(await this.evaluaEstaFicha(req.user, ficha.user_id, ficha.estandar_id))
    ) {
      throw new ForbiddenException('No tienes permisos para acceder a esta ficha.');
    }
    if (req.user.role === 'EVALUADOR') {
      await this.auditLogs.log({ user_id: req.user.id, action: 'FICHA_VIEWED', entity: 'fichas_registro', entityid: fichaId });
    }

    const fechaRegistro = ficha.submitted_at
      ? new Date(ficha.submitted_at).toLocaleDateString('es-MX', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
      : '';

    const fullName = ficha.form_data?.['nombreCompleto'] || ficha.users?.full_name || 'ficha-registro';

    const pdfBuffer = await this.pdfSvc.generateFichaRegistroPdf({
      ...ficha.form_data,
      nombreCompleto: ficha.form_data?.['nombreCompleto'] || ficha.users?.full_name,
      estandarCodigo: ficha.estandar_codigo,
      estandarCompetencia: ficha.estandar_nombre,
      fechaRegistro,
    });

    const nombreArchivo = nombreArchivoPdf('Ficha de Registro', `${ficha.estandar_codigo ?? ''} ${ficha.estandar_nombre ?? ''}`, fullName);

    res.status(HttpStatus.OK)
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': dispositionPdf(nombreArchivo),
        'Content-Length': pdfBuffer.length,
      })
      .end(pdfBuffer);
  }

  // ── PDF de la Evaluación Diagnóstica de un proceso (dueño, evaluador asignado, o admin) ──
  @Get('diagnostico/:processId')
  @UseGuards(JwtAuthGuard)
  async getDiagnosticoPdf(
    @Param('processId', ParseUUIDPipe) processId: string,
    @Req() req: AuthReq,
    @Res() res: Response,
  ) {
    const { data: process, error } = await this.supabase.admin
      .from('certification_processes')
      .select('participant_id, estandar_id, evaluator_id, estandares ( codigo, nombre ), participants ( full_name, user_id ), users:evaluator_id ( full_name )')
      .eq('id', processId)
      .single<{
        participant_id: string;
        estandar_id: string;
        evaluator_id: string;
        estandares: { codigo: string; nombre: string } | null;
        participants: { full_name: string; user_id: string } | null;
        users: { full_name: string } | null;
      }>();
    if (error || !process) throw new NotFoundException('Proceso de certificación no encontrado.');

    const isOwner = process.participants?.user_id === req.user.id;
    const isEvaluador = process.evaluator_id === req.user.id;
    if (!isOwner && !isEvaluador && !ADMIN_ROLES.includes(req.user.role)) {
      throw new ForbiddenException('No tienes permisos para acceder a este diagnóstico.');
    }

    const { data: diagnostic } = await this.supabase.admin
      .from('diagnostics').select('*').eq('process_id', processId).maybeSingle<{
        result: string | null;
        observations: string | null;
        applied_at: string | null;
        data: Record<string, any> | null;
      }>();
    if (!diagnostic) throw new NotFoundException('Este proceso todavía no tiene un diagnóstico registrado.');

    const modality = diagnostic.data?.['modality'] as 'presencial' | 'en_linea' | undefined;

    let questions: any[] = [];
    if (modality === 'en_linea') {
      const { data: q } = await this.supabase.admin
        .from('diagnostic_questions').select('*').eq('estandar_id', process.estandar_id).order('order_index');
      questions = q ?? [];
    }

    let photoUrl: string | null = null;
    if (modality === 'presencial') {
      const { data: evidence } = await this.supabase.admin
        .from('evidences')
        .select('file_path, mime_type')
        .eq('process_id', processId)
        .eq('evidence_type', 'diagnostico')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle<{ file_path: string; mime_type: string | null }>();

      if (evidence) {
        const { data: fileBlob } = await this.supabase.admin.storage.from('evidences').download(evidence.file_path);
        if (fileBlob) {
          const buffer = Buffer.from(await fileBlob.arrayBuffer());
          const mime = evidence.mime_type || 'image/jpeg';
          photoUrl = `data:${mime};base64,${buffer.toString('base64')}`;
        }
      }
    }

    const pdfBuffer = await this.pdfSvc.generateDiagnosticoPdf({
      estandarCodigo: process.estandares?.codigo ?? '',
      estandarNombre: process.estandares?.nombre ?? '',
      nombreCandidato: process.participants?.full_name ?? '',
      evaluatorName: process.users?.full_name ?? '',
      lugar: diagnostic.data?.['lugar'] ?? '',
      fechaAplicacion: new Date(diagnostic.data?.['submitted_at'] ?? diagnostic.applied_at ?? Date.now())
        .toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City' }),
      modality: modality ?? 'presencial',
      questions,
      answers: diagnostic.data?.['answers'] ?? [],
      calificacion: diagnostic.data?.['calificacion'],
      abiertaGrades: diagnostic.data?.['abierta_grades'] ?? [],
      result: diagnostic.result,
      observations: diagnostic.observations,
      decision: diagnostic.data?.['decision'],
      candidateSignature: diagnostic.data?.['candidate_signature'],
      evaluatorSignature: diagnostic.data?.['evaluator_signature'],
      photoUrl,
    });

    const nombreArchivo = nombreArchivoPdf('Evaluación Diagnóstica',
      `${process.estandares?.codigo ?? ''} ${process.estandares?.nombre ?? ''}`, process.participants?.full_name);

    res.status(HttpStatus.OK)
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': dispositionPdf(nombreArchivo),
        'Content-Length': pdfBuffer.length,
      })
      .end(pdfBuffer);
  }

  // ── Formatos de la ECE (dueño, evaluador asignado o administrador) ──

  private async procesoPdf(processId: string, req: AuthReq) {
    const { data: process, error } = await this.supabase.admin
      .from('certification_processes')
      .select('participant_id, estandar_id, evaluator_id, estandares ( codigo, nombre, puntaje_minimo ), participants ( full_name, user_id ), users:evaluator_id ( full_name )')
      .eq('id', processId)
      .single<ProcesoPdf>();
    if (error || !process) throw new NotFoundException('Proceso de certificación no encontrado.');

    const esCandidato = process.participants?.user_id === req.user.id;
    if (!esCandidato && process.evaluator_id !== req.user.id && !ADMIN_ROLES.includes(req.user.role)) {
      throw new ForbiddenException('No tienes permisos para acceder a este documento.');
    }
    return { process, esCandidato };
  }

  private async diagnosticoYCarta(processId: string) {
    const [{ data: diagnostic }, { data: carta }] = await Promise.all([
      this.supabase.admin.from('diagnostics').select('*').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('commitment_letters').select('*').eq('process_id', processId).maybeSingle(),
    ]);
    // La carta de interés y la de diagnóstico llevan la misma fecha que el diagnóstico.
    const fecha: string = diagnostic?.data?.submitted_at ?? diagnostic?.applied_at ?? carta?.signed_at ?? new Date().toISOString();
    return { diagnostic, carta, fecha, firmaCandidato: (carta?.signature_path as string | null) ?? null };
  }

  /** Candidato: la cédula y el instrumento se muestran una vez presentados los resultados. */
  private async exigirResultadosPresentados(processId: string, esCandidato: boolean) {
    if (!esCandidato) return;
    const { data } = await this.supabase.admin
      .from('results_presentations').select('presented_at').eq('process_id', processId).maybeSingle();
    if (!data?.presented_at) throw new ForbiddenException('Tu evaluador aún no te presenta tus resultados.');
  }

  /** Genera y envía el PDF; se llama "Documento - Estándar - Candidato" al descargarlo. */
  private async enviar(res: Response, doc: Record<string, any>, documento: string, process?: ProcesoPdf) {
    const nombre = nombreArchivoPdf(documento,
      process ? `${process.estandares?.codigo ?? ''} ${process.estandares?.nombre ?? ''}` : null,
      process?.participants?.full_name);
    const buffer = await this.pdfSvc.generate({ ...doc, info: { ...(doc.info ?? {}), title: nombre } });
    res.status(HttpStatus.OK)
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': dispositionPdf(nombre),
        'Content-Length': buffer.length,
      })
      .end(buffer);
  }

  @Get('carta-diagnostico/:processId')
  @UseGuards(JwtAuthGuard)
  async getCartaDiagnostico(@Param('processId', ParseUUIDPipe) processId: string, @Req() req: AuthReq, @Res() res: Response) {
    const { process } = await this.procesoPdf(processId, req);
    const { diagnostic, fecha } = await this.diagnosticoYCarta(processId);
    if (!diagnostic?.result) throw new NotFoundException('El diagnóstico todavía no concluye.');
    await this.enviar(res, cartaDiagnosticoTemplate({
      estandarCodigo: process.estandares?.codigo ?? '',
      estandarNombre: process.estandares?.nombre ?? '',
      fecha,
      modalidad: diagnostic.data?.modality ?? 'presencial',
      nivelCarta: nivelPorResultado(diagnostic.result)?.carta ?? null,
      decision: diagnostic.data?.decision ?? null,
      nombre: process.participants?.full_name ?? '',
      // Su propia firma: no se toma la del examen diagnóstico.
      firma: trazoDe(diagnostic.data?.firma_candidato_carta),
    }), 'Carta de diagnóstico', process);
  }

  /** Encuesta contestada. Opina sobre el evaluador: solo la ven el candidato y la administración. */
  private async enviarEncuesta(processId: string, code: string, nombre: string, req: AuthReq, res: Response) {
    const { process, esCandidato } = await this.procesoPdf(processId, req);
    if (!esCandidato && !ADMIN_ROLES.includes(req.user.role)) {
      throw new ForbiddenException('No tienes permisos para ver esta encuesta.');
    }
    const { data: definicion } = await this.supabase.admin
      .from('survey_definitions').select('id, name, questions').eq('code', code).maybeSingle();
    const { data: respuesta } = definicion
      ? await this.supabase.admin.from('survey_responses')
          .select('responses, firma, fecha_respuesta')
          .eq('process_id', processId).eq('survey_definition_id', definicion.id).maybeSingle()
      : { data: null };
    if (!definicion || !respuesta) throw new NotFoundException('Esta encuesta aún no se ha respondido.');

    const preguntas = (definicion.questions ?? []) as { key: string; label: string }[];
    await this.enviar(res, encuestaTemplate({
      titulo: definicion.name,
      estandarCodigo: process.estandares?.codigo ?? '',
      estandarNombre: process.estandares?.nombre ?? '',
      nombre: process.participants?.full_name ?? '',
      fecha: respuesta.fecha_respuesta,
      firma: respuesta.firma,
      preguntas: preguntas.map((q) => ({ texto: q.label, respuesta: respuesta.responses?.[q.key] ?? null })),
    }), nombre, process);
  }

  @Get('encuesta-evaluacion/:processId')
  @UseGuards(JwtAuthGuard)
  getEncuestaEvaluacion(@Param('processId', ParseUUIDPipe) processId: string, @Req() req: AuthReq, @Res() res: Response) {
    return this.enviarEncuesta(processId, 'ENCUESTA_SATISFACCION', 'Encuesta del proceso de evaluación', req, res);
  }

  @Get('encuesta-certificacion/:processId')
  @UseGuards(JwtAuthGuard)
  getEncuestaCertificacion(@Param('processId', ParseUUIDPipe) processId: string, @Req() req: AuthReq, @Res() res: Response) {
    return this.enviarEncuesta(processId, 'ENCUESTA_PROCESO_CERTIFICACION', 'Encuesta del proceso de certificación', req, res);
  }

  @Get('carta-interes/:processId')
  @UseGuards(JwtAuthGuard)
  async getCartaInteres(@Param('processId', ParseUUIDPipe) processId: string, @Req() req: AuthReq, @Res() res: Response) {
    const { process } = await this.procesoPdf(processId, req);
    const { fecha, firmaCandidato } = await this.diagnosticoYCarta(processId);
    await this.enviar(res, cartaInteresTemplate({
      estandarCodigo: process.estandares?.codigo ?? '',
      estandarNombre: process.estandares?.nombre ?? '',
      fecha,
      nombre: process.participants?.full_name ?? '',
      firma: firmaCandidato,
    }), 'Carta de Solicitud de Interés', process);
  }

  @Get('plan/:processId')
  @UseGuards(JwtAuthGuard)
  async getPlan(@Param('processId', ParseUUIDPipe) processId: string, @Req() req: AuthReq, @Res() res: Response) {
    const { process, esCandidato } = await this.procesoPdf(processId, req);
    const { data: plan } = await this.supabase.admin
      .from('evaluation_plans').select('*').eq('process_id', processId).maybeSingle();
    if (!plan || (esCandidato && plan.status === 'borrador')) throw new NotFoundException('Todavía no hay un plan de evaluación.');
    const { diagnostic } = await this.diagnosticoYCarta(processId);
    const nivel = nivelPorResultado(diagnostic?.result);
    const c = (plan.criteria ?? {}) as Record<string, any>;
    await this.enviar(res, planEvaluacionTemplate({
      evaluador: process.users?.full_name ?? '',
      candidato: process.participants?.full_name ?? '',
      estandarCodigo: process.estandares?.codigo ?? '',
      estandarNombre: process.estandares?.nombre ?? '',
      fecha: plan.planned_start ?? plan.created_at,
      resultadoDiagnostico: nivel?.carta ?? diagnostic?.result ?? '',
      sugirioCapacitacion: nivel?.carta === 'Bajo',
      actividades: c.actividades ?? [],
      requerimientos: c.requerimientos ?? [],
      responsableInsumos: c.responsable_insumos ?? '',
      puntajeMinimo: process.estandares?.puntaje_minimo ?? null,
      evaluacion: c.evaluacion ?? { lugar: plan.location, fecha: plan.planned_start },
      presentacion: c.presentacion ?? {},
      firmaEvaluador: c.evaluator_signature ?? null,
      firmaCandidato: trazoDe(c.firma_candidato),
      aceptado: plan.status === 'aprobado',
    }), 'Plan de Evaluación', process);
  }

  @Get('cedula/:processId')
  @UseGuards(JwtAuthGuard)
  async getCedula(@Param('processId', ParseUUIDPipe) processId: string, @Req() req: AuthReq, @Res() res: Response) {
    const { process, esCandidato } = await this.procesoPdf(processId, req);
    await this.exigirResultadosPresentados(processId, esCandidato);
    const [{ data: cedula }, { data: judgment }, { data: results }] = await Promise.all([
      this.supabase.admin.from('evaluation_cedulas').select('*').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('process_judgments').select('result').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('results_presentations').select('participant_accepted, observations').eq('process_id', processId).maybeSingle(),
    ]);
    if (!cedula) throw new NotFoundException('La cédula de evaluación todavía no se genera.');
    const d = (cedula.data ?? {}) as Record<string, any>;
    const areas = (d.areas_oportunidad ?? []) as { codigo: string; retroalimentacion: string }[];
    await this.enviar(res, cedulaEvaluacionTemplate({
      evaluador: process.users?.full_name ?? '',
      candidato: process.participants?.full_name ?? '',
      estandarCodigo: process.estandares?.codigo ?? '',
      estandarNombre: process.estandares?.nombre ?? '',
      fecha: d.fecha_documento ?? cedula.generated_at,
      puntajeObtenido: d.puntaje_obtenido ?? null,
      puntajeMinimo: d.puntaje_minimo ?? null,
      juicio: judgment?.result ?? null,
      mejoresPracticas: d.mejores_practicas ?? null,
      areasOportunidad: [...new Set(areas.map((a) => a.retroalimentacion))],
      noCubiertos: areas.map((a) => a.codigo),
      recomendaciones: d.recomendaciones ?? null,
      incidencias: d.incidencias ?? null,
      aceptado: results?.participant_accepted ?? null,
      // QA-0044/0082: solo lo que escribió el candidato; antes se imprimía también el mensaje del evaluador.
      comentarios: results?.observations?.split('Comentarios del candidato:')[1]?.trim() || null,
      firmaEvaluador: d.evaluator_signature ?? null,
      firmaCandidato: trazoDe(d.firma_candidato_cedula),
    }), 'Cédula de Evaluación', process);
  }

  @Get('instrumento/:processId')
  @UseGuards(JwtAuthGuard)
  async getInstrumento(@Param('processId', ParseUUIDPipe) processId: string, @Req() req: AuthReq, @Res() res: Response) {
    const { process, esCandidato } = await this.procesoPdf(processId, req);
    await this.exigirResultadosPresentados(processId, esCandidato);
    const { data: rows } = await this.supabase.admin
      .from('evaluation_reactivos')
      .select('respuesta, observaciones, modalidad, reactivos ( codigo_reactivo, descripcion, peso, es_actitud_valor, orden, criterio, guias_observacion ( id, titulo, tipo, orden ) )')
      .eq('process_id', processId);
    if (!rows?.length) throw new NotFoundException('El instrumento todavía no se aplica.');

    const grupos = new Map<string, InstrumentoGrupo & { orden: number }>();
    const ordenadas = [...(rows as any[])].sort((a, b) => (a.reactivos?.orden ?? 0) - (b.reactivos?.orden ?? 0));
    for (const r of ordenadas) {
      const g = r.reactivos?.guias_observacion;
      const key = g?.id ?? 'sin-guia';
      if (!grupos.has(key)) grupos.set(key, { titulo: g?.titulo ?? 'Instrumento', tipo: g?.tipo ?? 'guia_observacion', orden: g?.orden ?? 0, filas: [] });
      grupos.get(key)!.filas.push({
        codigo: r.reactivos?.codigo_reactivo ?? '',
        descripcion: r.reactivos?.descripcion ?? '',
        peso: Number(r.reactivos?.peso ?? 0),
        ahv: !!r.reactivos?.es_actitud_valor,
        respuesta: r.respuesta,
        modalidad: r.modalidad ?? null,
        observaciones: r.observaciones ?? null,
      });
    }
    const calculo = (ordenadas as any[]).map((r) => {
      const codigo: string = r.reactivos?.codigo_reactivo ?? '';
      return {
        criterio: r.reactivos?.criterio || criterioDe(codigo),
        peso: Number(r.reactivos?.peso ?? 0),
        es_actitud_valor: !!r.reactivos?.es_actitud_valor,
        respuesta: r.respuesta as boolean | null,
      };
    });
    const minimo = process.estandares?.puntaje_minimo ?? null;
    const redondear = (n: number) => Math.round(n * 100) / 100;
    const cumplidos = redondear(calculo.filter((r) => !r.es_actitud_valor && r.respuesta === true).reduce((s, r) => s + r.peso, 0));
    const ahv = redondear(calculo.filter((r) => r.es_actitud_valor && r.respuesta === false).reduce((s, r) => s + r.peso, 0));
    const { data: juicio } = await this.supabase.admin
      .from('process_judgments').select('result').eq('process_id', processId).maybeSingle();

    const [{ data: cedula }, { data: plan }] = await Promise.all([
      this.supabase.admin.from('evaluation_cedulas').select('data').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('evaluation_plans').select('planned_start, planned_end, criteria').eq('process_id', processId).maybeSingle(),
    ]);
    await this.enviar(res, instrumentoEvaluacionTemplate({
      evaluador: process.users?.full_name ?? '',
      candidato: process.participants?.full_name ?? '',
      estandarCodigo: process.estandares?.codigo ?? '',
      estandarNombre: process.estandares?.nombre ?? '',
      fecha: cedula?.data?.fecha_documento ?? plan?.planned_end ?? plan?.planned_start ?? new Date().toISOString(),
      grupos: [...grupos.values()].sort((a, b) => a.orden - b.orden),
      firmaEvaluador: cedula?.data?.evaluator_signature ?? plan?.criteria?.evaluator_signature ?? null,
      firmaCandidato: trazoDe(cedula?.data?.firma_candidato_instrumento),
      resumen: {
        cumplidos, ahv, total: redondear(calcularJuicio(calculo, minimo).obtenido), minimo: minimo === null ? null : Number(minimo),
        juicio: juicio?.result ?? null,
      },
    }), 'Instrumento de Evaluación', process);
  }

  @Get('constancia-participacion/:processId')
  @UseGuards(JwtAuthGuard)
  async getConstancia(@Param('processId', ParseUUIDPipe) processId: string, @Req() req: AuthReq, @Res() res: Response) {
    const { process, esCandidato } = await this.procesoPdf(processId, req);
    await this.exigirResultadosPresentados(processId, esCandidato);
    const [{ data: juicio }, { data: folio }] = await Promise.all([
      this.supabase.admin.from('process_judgments').select('issued_at').eq('process_id', processId).maybeSingle(),
      this.supabase.admin.from('certification_processes').select('folio').eq('id', processId).maybeSingle(),
    ]);
    if (!juicio) throw new NotFoundException('La constancia se genera al concluir la evaluación.');
    await this.enviar(res, constanciaParticipacionTemplate({
      estandarCodigo: process.estandares?.codigo ?? '',
      estandarNombre: process.estandares?.nombre ?? '',
      nombre: process.participants?.full_name ?? '',
      folio: folio?.folio ?? '',
      fecha: juicio.issued_at,
      evaluador: process.users?.full_name ?? '',
    }), 'Constancia de participación', process);
  }
}
