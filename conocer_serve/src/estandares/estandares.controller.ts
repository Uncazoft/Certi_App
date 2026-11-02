import {
  Controller, Get, Post, Patch, Delete,
  Body, Param, Query, Request, UseGuards, UseInterceptors, UploadedFile,
  HttpCode, HttpStatus, ParseUUIDPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { GuardarBateriasDto } from './dto/baterias.dto';
import { EstandaresService } from './estandares.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateEstandarDto } from './dto/create-estandar.dto';
import { CreateGuiaDto } from './dto/create-guia.dto';
import { CreateReactivoDto } from './dto/create-reactivo.dto';
import { ImportIecDto } from './dto/import-iec.dto';
import { UpdateEstandarDto } from './dto/update-estandar.dto';
import { UpdateGuiaDto } from './dto/update-guia.dto';
import { UpdateReactivoDto } from './dto/update-reactivo.dto';

interface Req extends Request {
  user: { id: string; role: string };
}

@Controller()
@UseGuards(JwtAuthGuard)
export class EstandaresController {
  constructor(private readonly svc: EstandaresService) {}

  // ────────────────── ESTÁNDARES ─────────────────────────────────────────────
  @Get('estandares')
  list(@Query('search') search: string) { return this.svc.list(search); }

  @Get('estandares/:id')
  getOne(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getOne(id); }

  @Post('estandares')
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateEstandarDto, @Request() req: Req) {
    return this.svc.create(dto, req.user);
  }

  @Patch('estandares/:id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEstandarDto,
    @Request() req: Req,
  ) { return this.svc.update(id, dto, req.user); }

  @Delete('estandares/:id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.remove(id, req.user);
  }

  // ────────────────── BATERÍAS DE PREGUNTAS (solo admin) ─────────────────────
  /** Lee el PDF o Word del IEC y devuelve una vista previa; todavía no guarda nada. */
  @Post('estandares/:id/baterias/analizar')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }))
  analizarBaterias(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
    @Request() req: Req,
  ) { return this.svc.analizarBaterias(id, file, req.user); }

  @Get('estandares/:id/baterias')
  listBaterias(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) { return this.svc.listBaterias(id, req.user); }

  @Post('estandares/:id/baterias')
  guardarBaterias(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GuardarBateriasDto,
    @Request() req: Req,
  ) { return this.svc.guardarBaterias(id, dto, req.user); }

  /** Carga el Instrumento de Evaluación completo desde el Excel del estándar (solo admin). */
  @Post('estandares/:id/iec/import')
  @HttpCode(HttpStatus.CREATED)
  importIec(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ImportIecDto,
    @Request() req: Req,
  ) { return this.svc.importIec(id, dto, req.user); }

  // ────────────────── GUÍAS DE OBSERVACIÓN ────────────────────────────────────
  @Post('estandares/:id/guias')
  @HttpCode(HttpStatus.CREATED)
  createGuia(
    @Param('id', ParseUUIDPipe) estandarId: string,
    @Body() dto: CreateGuiaDto,
    @Request() req: Req,
  ) { return this.svc.createGuia(estandarId, dto, req.user); }

  @Patch('guias/:id')
  updateGuia(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGuiaDto,
    @Request() req: Req,
  ) { return this.svc.updateGuia(id, dto, req.user); }

  @Delete('guias/:id')
  removeGuia(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.removeGuia(id, req.user);
  }

  // ────────────────── REACTIVOS ────────────────────────────────────────────────
  @Post('guias/:id/reactivos')
  @HttpCode(HttpStatus.CREATED)
  createReactivo(
    @Param('id', ParseUUIDPipe) guiaId: string,
    @Body() dto: CreateReactivoDto,
    @Request() req: Req,
  ) { return this.svc.createReactivo(guiaId, dto, req.user); }

  @Patch('reactivos/:id')
  updateReactivo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReactivoDto,
    @Request() req: Req,
  ) { return this.svc.updateReactivo(id, dto, req.user); }

  @Delete('reactivos/:id')
  removeReactivo(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.removeReactivo(id, req.user);
  }
}
