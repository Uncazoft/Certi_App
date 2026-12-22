import { dispositionPdf, nombreArchivoPdf } from '../pdf/nombre-archivo';
import {
  Controller, Get, Post, Patch,
  Body, Param, Query, Request, Res, UseGuards,
  HttpCode, HttpStatus, ParseUUIDPipe,
} from '@nestjs/common';
import { CertificatesService } from './certificates.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateCertificateRequestDto } from './dto/create-certificate-request.dto';
import { ReviewCertificateRequestDto } from './dto/review-certificate-request.dto';
import { RevokeCertificateDto } from './dto/revoke-certificate.dto';
import { CorregirFolioDto, PreferenciasEntregaDto, UpdateTramiteDto } from './dto/update-tramite.dto';
import { Limitador } from '../common/limitador';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import { PdfService } from '../pdf/pdf.service';
import { certificadoTemplate } from '../pdf/formatos.template';
import type { Response } from 'express';

interface Req extends Request {
  user: { id: string; role: string; email: string };
}

/** Verificación pública: hasta 60 consultas por IP cada 5 min. */
const limiteVerificacion = new Limitador(60, 5 * 60 * 1000, 'Hiciste muchas consultas seguidas. Espera unos minutos e intenta de nuevo.');

@Controller()
export class CertificatesController {
  constructor(
    private readonly svc: CertificatesService,
    private readonly configuracion: ConfiguracionService,
    private readonly pdf: PdfService,
  ) {}

  // ── Pública, sin autenticación: usada por la página /verificar ──
  @Get('certificates/verify/:ref')
  async verify(@Param('ref') ref: string, @Request() req: { ip?: string }) {
    await this.configuracion.exigirModulo('verificacionPublica', 'La verificación pública de certificados no está disponible por el momento.');
    // Pública: limita consultas por IP para que no se pueda probar folios en masa.
    limiteVerificacion.registrar(req.ip ?? 'desconocida');
    return this.svc.verifyPublic(ref);
  }

  // ── Pública: PDF del certificado vigente (lo mismo que ya muestra /verificar) ──
  @Get('certificates/pdf/:ref')
  async pdfCertificado(@Param('ref') ref: string, @Request() req: { ip?: string }, @Res() res: Response) {
    await this.configuracion.exigirModulo('verificacionPublica', 'La verificación pública de certificados no está disponible por el momento.');
    limiteVerificacion.registrar(req.ip ?? 'desconocida');
    const d = await this.svc.datosPdf(ref);
    const nombre = nombreArchivoPdf('Certificado', `${d.estandarCodigo} ${d.estandarNombre}`, d.nombre);
    const buffer = await this.pdf.generate({ ...certificadoTemplate(d), info: { title: nombre } });
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': dispositionPdf(nombre),
      // Lleva el nombre de una persona: que no salga en buscadores.
      'X-Robots-Tag': 'noindex',
      'Content-Length': buffer.length,
    }).end(buffer);
  }

  @UseGuards(JwtAuthGuard)
  @Get('certificates/mine')
  listMine(@Request() req: Req) {
    return this.svc.listMine(req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Get('certificates/validation-logs')
  validationLogs(@Request() req: Req) {
    return this.svc.listValidationLogs(req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Get('certificates')
  list(
    @Query('participant_id') participantId: string,
    @Query('course_id') courseId: string,
    @Request() req: Req,
  ) {
    return this.svc.list(req.user, { participant_id: participantId, course_id: courseId });
  }

  @UseGuards(JwtAuthGuard)
  @Patch('certificates/:id/revoke')
  revoke(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevokeCertificateDto,
    @Request() req: Req,
  ) {
    return this.svc.revoke(id, dto.reason, req.user);
  }

  // ── Trámite de certificado (certificate_requests) ──
  @UseGuards(JwtAuthGuard)
  @Get('certificate-requests')
  listRequests(@Query('process_id') processId: string, @Request() req: Req) {
    return this.svc.listRequests(req.user, processId);
  }

  @UseGuards(JwtAuthGuard)
  @Post('certificate-requests')
  @HttpCode(HttpStatus.CREATED)
  createRequest(@Body() dto: CreateCertificateRequestDto, @Request() req: Req) {
    return this.svc.createRequest(dto, req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('certificate-requests/:id/review')
  reviewRequest(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewCertificateRequestDto, @Request() req: Req) {
    return this.svc.reviewRequest(id, dto, req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('certificate-requests/:id/preferencias')
  setPreferences(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PreferenciasEntregaDto, @Request() req: Req) {
    return this.svc.setPreferences(id, dto, req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('certificate-requests/:id/tramite')
  updateTramite(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTramiteDto, @Request() req: Req) {
    return this.svc.updateTramite(id, dto, req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('certificate-requests/:id/folio')
  corregirFolio(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CorregirFolioDto, @Request() req: Req) {
    return this.svc.corregirFolio(id, dto, req.user);
  }
}
