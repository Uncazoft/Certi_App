import {
  Controller, Get, Post,
  Body, Param, Request, UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { StagesService } from './stages.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AcceptRightsDto } from './dto/accept-rights.dto';
import { SaveDiagnosticDto } from './dto/save-diagnostic.dto';
import { StartDiagnosticDto } from './dto/start-diagnostic.dto';
import { SubmitDiagnosticAnswersDto } from './dto/submit-diagnostic-answers.dto';
import { SignCommitmentDto } from './dto/sign-commitment.dto';
import { SavePlanDto } from './dto/save-plan.dto';
import { CopiarPlanDto } from './dto/copiar-plan.dto';
import { ReviewPlanDto } from './dto/review-plan.dto';
import { CompleteGenericStageDto } from './dto/complete-generic-stage.dto';
import { BulkReactivosDto } from './dto/bulk-reactivos.dto';
import { CloseCedulaDto } from './dto/close-cedula.dto';
import { EmitJudgmentDto } from './dto/emit-judgment.dto';
import { PresentResultsDto } from './dto/present-results.dto';
import { SubmitSurveyDto } from './dto/submit-survey.dto';
import { StageCandidateAccessDto } from './dto/stage-candidate-access.dto';
import { AvisoGrupoDto } from './dto/aviso-grupo.dto';
import { RespondResultsDto } from './dto/respond-results.dto';
import { RespondPlanDto } from './dto/respond-plan.dto';
import { FirmarDocumentoDto } from './dto/firmar-documento.dto';
import { CorrectSurveyDto } from './dto/correct-survey.dto';
import { PaperSignatureDto } from './dto/paper-signature.dto';
import { ReactivoRespuestaDto } from './dto/bulk-reactivos.dto';
import { CorregirReactivoDto, FirmaCandidatoDto, RespuestasBateriaDto } from './dto/precalificacion.dto';

interface Req extends Request {
  user: { id: string; role: string; email: string };
  ip?: string;
  headers: Request['headers'] & { 'user-agent'?: string };
}

/** IP y navegador/dispositivo desde donde firmó el candidato. */
const origenDe = (req: Req) => ({ ip: req.ip ?? null, dispositivo: req.headers['user-agent'] ?? null });

@Controller('certification-process/:id')
@UseGuards(JwtAuthGuard)
export class StagesController {
  constructor(private readonly svc: StagesService) {}

  // ── Visibilidad de la etapa para el candidato (evaluador/admin) ──
  @Post('stages/:code/candidate-access')
  setStageCandidateAccess(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('code') code: string,
    @Body() dto: StageCandidateAccessDto,
    @Request() req: Req,
  ) {
    return this.svc.setStageCandidateAccess(id, code, dto.enabled, req.user);
  }

  // ── Modo grupo: resumen del grupo y aviso a todos sus candidatos ──
  @Get('grupo')
  resumenGrupo(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.resumenGrupo(id, req.user);
  }

  @Post('grupo/aviso')
  avisoAlGrupo(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AvisoGrupoDto, @Request() req: Req) {
    return this.svc.avisoAlGrupo(id, dto.mensaje, req.user);
  }

  /** El formato se firmó en papel y el evaluador registra el escaneo. */
  @Post('paper-signature')
  registerPaperSignature(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PaperSignatureDto, @Request() req: Req) {
    return this.svc.registerPaperSignature(id, dto, req.user);
  }

  /** Documentos y ficha del candidato, para el evaluador del expediente. */
  @Get('candidate-files')
  getCandidateFiles(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getCandidateFiles(id, req.user);
  }

  // ── 1) Derechos y obligaciones ──
  @Get('rights')
  getRights(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getRights(id, req.user);
  }
  @Post('rights')
  acceptRights(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AcceptRightsDto, @Request() req: Req) {
    return this.svc.acceptRights(id, dto, req.user);
  }

  // ── 2) Diagnóstico ──
  @Get('diagnostic')
  getDiagnostic(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getDiagnostic(id, req.user);
  }
  @Post('diagnostic')
  saveDiagnostic(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveDiagnosticDto, @Request() req: Req) {
    return this.svc.saveDiagnostic(id, dto, req.user);
  }
  @Post('diagnostic/start')
  startDiagnostic(@Param('id', ParseUUIDPipe) id: string, @Body() dto: StartDiagnosticDto, @Request() req: Req) {
    return this.svc.startDiagnostic(id, dto, req.user);
  }
  @Get('diagnostic/questions')
  getDiagnosticQuestions(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getDiagnosticQuestions(id, req.user);
  }
  @Post('diagnostic/answers')
  submitDiagnosticAnswers(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitDiagnosticAnswersDto, @Request() req: Req) {
    return this.svc.submitDiagnosticAnswers(id, dto, req.user);
  }

  /** Modalidad presencial: el candidato firma en la app. */
  @Post('diagnostic/candidate-signature')
  signPresencialDiagnostic(@Param('id', ParseUUIDPipe) id: string, @Body() dto: FirmaCandidatoDto, @Request() req: Req) {
    return this.svc.signPresencialDiagnostic(id, dto, req.user);
  }

  // ── 3) Carta compromiso ──
  @Get('commitment')
  getCommitment(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getCommitment(id, req.user);
  }
  @Post('commitment')
  signCommitment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SignCommitmentDto, @Request() req: Req) {
    return this.svc.signCommitment(id, dto, req.user);
  }

  // ── 4) Plan de evaluación ──
  @Get('plan')
  getPlan(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getPlan(id, req.user);
  }
  @Post('plan')
  savePlan(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SavePlanDto, @Request() req: Req) {
    return this.svc.savePlan(id, dto, req.user);
  }
  /** Modo grupo: usar este plan para otros expedientes del mismo estándar. */
  @Post('plan/copiar')
  copiarPlan(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CopiarPlanDto, @Request() req: Req) {
    return this.svc.copiarPlan(id, dto, req.user);
  }
  /** El candidato acepta el plan o pide cambios. */
  @Post('plan/respond')
  respondPlan(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RespondPlanDto, @Request() req: Req) {
    return this.svc.respondPlan(id, dto, req.user, origenDe(req));
  }

  /** Documentos acordados que el candidato todavía no firma (expedientes anteriores al cambio). */
  @Get('firmas-pendientes')
  firmasPendientes(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.firmasPendientes(id, req.user);
  }
  @Post('firmar-documento')
  firmarDocumento(@Param('id', ParseUUIDPipe) id: string, @Body() dto: FirmarDocumentoDto, @Request() req: Req) {
    return this.svc.firmarDocumento(id, dto.documento, dto.firma, req.user, origenDe(req));
  }
  @Post('plan/review')
  reviewPlan(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewPlanDto, @Request() req: Req) {
    return this.svc.reviewPlan(id, dto, req.user);
  }

  // ── 5) Preparación de la evaluación ──
  @Post('preparacion/complete')
  completePreparacion(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CompleteGenericStageDto, @Request() req: Req) {
    return this.svc.completePreparacion(id, dto, req.user);
  }

  // ── 6) Recopilación de evidencias (cierre; la carga vive en /evidences) ──
  @Post('evidence-stage/complete')
  completeEvidenceStage(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.completeEvidenceStage(id, req.user);
  }

  // ── 7) Instrumento de evaluación (reactivos) ──
  @Get('instrument')
  getInstrument(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getInstrument(id, req.user);
  }
  @Post('instrument/init')
  initInstrument(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.initInstrument(id, req.user);
  }
  @Post('instrument/bulk')
  bulkSaveReactivos(@Param('id', ParseUUIDPipe) id: string, @Body() dto: BulkReactivosDto, @Request() req: Req) {
    return this.svc.bulkSaveReactivos(id, dto, req.user);
  }

  /** Guarda un reactivo al calificarlo. */
  @Post('instrument/reactivo')
  saveReactivo(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReactivoRespuestaDto, @Request() req: Req) {
    return this.svc.saveReactivo(id, dto, req.user);
  }
  @Get('instrument/:reactivoId/bateria')
  getBateria(@Param('id', ParseUUIDPipe) id: string, @Param('reactivoId', ParseUUIDPipe) reactivoId: string, @Request() req: Req) {
    return this.svc.getBateria(id, reactivoId, req.user);
  }
  @Post('instrument/:reactivoId/bateria')
  saveBateria(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('reactivoId', ParseUUIDPipe) reactivoId: string,
    @Body() dto: RespuestasBateriaDto,
    @Request() req: Req,
  ) {
    return this.svc.saveBateria(id, reactivoId, dto, req.user);
  }

  // ── Pre-calificación ──
  @Get('precalificacion')
  getPrecalificacion(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getPrecalificacion(id, req.user);
  }
  @Post('precalificacion')
  emitPrecalificacion(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.emitPrecalificacion(id, req.user);
  }
  @Post('precalificacion/correccion')
  corregirReactivo(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CorregirReactivoDto, @Request() req: Req) {
    return this.svc.corregirReactivo(id, dto, req.user);
  }

  // ── 8) Cédula de evaluación ──
  @Get('cedula')
  getCedula(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getCedula(id, req.user);
  }
  @Post('cedula/close')
  closeCedula(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseCedulaDto, @Request() req: Req) {
    return this.svc.closeCedula(id, dto, req.user);
  }
  /** Cédula calculada en vivo con las reglas del IEC (puntaje, AHV, cobertura). */
  @Get('cedula/preview')
  previewCedula(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.previewCedula(id, req.user);
  }
  /** Productos que pide el EC (listas de cotejo) y su estado de entrega. */
  @Get('products')
  getRequiredProducts(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getRequiredProducts(id, req.user);
  }
  @Get('readiness')
  checkReadiness(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.checkReadinessForActor(id, req.user);
  }

  // ── 9) Emisión de juicio ──
  @Get('judgment')
  getJudgment(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getJudgment(id, req.user);
  }
  @Post('judgment')
  emitJudgment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: EmitJudgmentDto, @Request() req: Req) {
    return this.svc.emitJudgment(id, dto, req.user);
  }

  // ── 10) Presentación de resultados ──
  @Get('results-presentation')
  getResultsPresentation(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getResultsPresentation(id, req.user);
  }
  @Post('results-presentation')
  presentResults(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PresentResultsDto, @Request() req: Req) {
    return this.svc.presentResults(id, dto, req.user);
  }

  /** El candidato manifiesta su conformidad con la cédula y responde la encuesta. */
  @Post('results-presentation/respond')
  respondResults(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RespondResultsDto, @Request() req: Req) {
    return this.svc.respondResults(id, dto, req.user, origenDe(req));
  }

  // ── 12/13) Encuestas ──
  @Get('surveys/definition/:code')
  getSurveyDefinition(@Param('id', ParseUUIDPipe) id: string, @Param('code') code: string, @Request() req: Req) {
    return this.svc.getSurveyDefinition(id, code, req.user);
  }
  @Post('close')
  closeWithoutSurvey(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.closeWithoutSurvey(id, req.user);
  }
  /** Encuesta 2: el administrador autoriza la corrección y el candidato la hace. */
  @Post('surveys/correction/allow')
  allowSurveyCorrection(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.allowSurveyCorrection(id, req.user);
  }
  @Post('surveys/correction')
  correctSurvey(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CorrectSurveyDto, @Request() req: Req) {
    return this.svc.correctSurvey(id, dto, req.user);
  }
  @Get('surveys')
  getSurveyResponses(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getSurveyResponses(id, req.user);
  }
  @Post('surveys')
  submitSurvey(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitSurveyDto, @Request() req: Req) {
    return this.svc.submitSurvey(id, dto, req.user);
  }
}
