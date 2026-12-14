import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Request, UploadedFile,
  UseGuards, UseInterceptors,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ArchivoInterceptor } from '../common/archivos/archivo.interceptor';
import { JwtUser } from '../certification-process/certification-process.service';
import { EvidenciaGrupoService } from './evidencia-grupo.service';
import { EliminarEvidenciaGrupoDto, SubirEvidenciaGrupoDto } from './dto/evidencia-grupo.dto';

interface Req extends Request { user: JwtUser }

/** Evidencia de la evaluación del grupo (fotos, lista de asistencia firmada…). */
@Controller('grupos/:groupId/evidencia')
@UseGuards(JwtAuthGuard)
export class EvidenciaGrupoController {
  constructor(private readonly svc: EvidenciaGrupoService) {}

  @Get()
  listar(@Param('groupId', ParseUUIDPipe) groupId: string, @Request() req: Req) {
    return this.svc.listar(groupId, req.user);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(ArchivoInterceptor('evidencia'))
  subir(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: SubirEvidenciaGrupoDto,
    @Request() req: Req,
  ) {
    return this.svc.subir(groupId, file, dto, req.user);
  }

  // DELETE con cuerpo { motivo } (obligatorio para el Admin).
  @Delete(':id')
  eliminar(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EliminarEvidenciaGrupoDto,
    @Request() req: Req,
  ) {
    return this.svc.eliminar(groupId, id, dto.motivo, req.user);
  }
}
