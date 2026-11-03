import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Request,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { ArchivoInterceptor } from '../common/archivos/archivo.interceptor';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { EvaluatorDocumentsService } from './evaluator-documents.service';
import { UploadEvaluatorDocumentDto } from './dto/upload-evaluator-document.dto';
import { ReviewEvaluatorDocumentDto } from './dto/review-evaluator-document.dto';

interface Req extends Request {
  user: { id: string; role: string; email: string };
}

@Controller('evaluator-documents')
@UseGuards(JwtAuthGuard)
export class EvaluatorDocumentsController {
  constructor(private readonly svc: EvaluatorDocumentsService) {}

  @Get('mine')
  listMine(@Request() req: Req) {
    return this.svc.listMine(req.user);
  }

  @Get('user/:userId')
  listFor(@Param('userId', ParseUUIDPipe) userId: string, @Request() req: Req) {
    return this.svc.listFor(userId, req.user);
  }

  @Get(':id/url')
  getUrl(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getSignedUrl(id, req.user);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(ArchivoInterceptor('documento'))
  upload(@UploadedFile() file: Express.Multer.File, @Body() dto: UploadEvaluatorDocumentDto, @Request() req: Req) {
    return this.svc.upload(file, dto.type, req.user);
  }

  @Patch(':id/review')
  review(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewEvaluatorDocumentDto, @Request() req: Req) {
    return this.svc.review(id, dto, req.user);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.remove(id, req.user);
  }
}
