import {
  Controller, Get, Post, Patch, Delete,
  Body, Param, Query, Request, UseGuards, UseInterceptors,
  UploadedFile, HttpCode, HttpStatus, ParseUUIDPipe,
} from '@nestjs/common';
import { ArchivoInterceptor } from '../common/archivos/archivo.interceptor';
import { EvidencesService } from './evidences.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UploadEvidenceDto } from './dto/upload-evidence.dto';
import { ReviewEvidenceDto } from './dto/review-evidence.dto';

interface Req extends Request {
  user: { id: string; role: string; email: string };
}

/** Bandeja de revisión: evidencias de todos los expedientes del evaluador. */
@Controller('evidencias')
@UseGuards(JwtAuthGuard)
export class BandejaEvidenciasController {
  constructor(private readonly svc: EvidencesService) {}

  // GET /evidencias/bandeja?estado=pendiente|requiere_correccion|rechazada
  @Get('bandeja')
  bandeja(@Query('estado') estado: string | undefined, @Request() req: Req) {
    return this.svc.bandeja(req.user, estado || 'pendiente');
  }
}

@Controller('certification-process/:processId/evidences')
@UseGuards(JwtAuthGuard)
export class EvidencesController {
  constructor(private readonly svc: EvidencesService) {}

  @Get()
  list(@Param('processId', ParseUUIDPipe) processId: string, @Request() req: Req) {
    return this.svc.list(processId, req.user);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(ArchivoInterceptor('evidencia'))
  upload(
    @Param('processId', ParseUUIDPipe) processId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadEvidenceDto,
    @Request() req: Req,
  ) {
    return this.svc.upload(processId, file, dto, req.user);
  }

  @Get(':id/url')
  getUrl(@Param('processId', ParseUUIDPipe) processId: string, @Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getSignedUrl(id, req.user);
  }

  @Patch(':id')
  review(
    @Param('processId', ParseUUIDPipe) processId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewEvidenceDto,
    @Request() req: Req,
  ) {
    return this.svc.review(id, dto, req.user);
  }

  @Delete(':id')
  remove(
    @Param('processId', ParseUUIDPipe) processId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: Req,
  ) {
    return this.svc.remove(id, req.user);
  }
}
