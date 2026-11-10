import {
  Controller, Get, Post,
  Body, Param, Query, Request, UseGuards,
  HttpCode, HttpStatus, ParseUUIDPipe,
} from '@nestjs/common';
import { CertificationProcessService } from './certification-process.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateProcessDto } from './dto/create-process.dto';
import { FormarGrupoDto } from './dto/formar-grupo.dto';
import { DeleteGroupDto } from './dto/delete-group.dto';
import { MoverGrupoDto, InscripcionDto } from './dto/lote-grupo.dto';
import { UnirseGrupoDto } from './dto/unirse-grupo.dto';

interface Req extends Request {
  user: { id: string; role: string; email: string };
}

@Controller('certification-process')
@UseGuards(JwtAuthGuard)
export class CertificationProcessController {
  constructor(private readonly svc: CertificationProcessService) {}

  @Get('qualified-evaluators')
  getQualifiedEvaluators(@Query('estandar_id', ParseUUIDPipe) estandarId: string, @Request() req: Req) {
    return this.svc.getQualifiedEvaluators(estandarId, req.user);
  }

  // GET /certification-process/mine/planes — estado del plan de cada expediente del evaluador
  @Get('mine/planes')
  planesMios(@Request() req: Req) {
    return this.svc.planesMios(req.user);
  }

  @Get('mine')
  listMine(@Query('status') status: string, @Request() req: Req) {
    return this.svc.listMine(req.user, status);
  }

  @Get()
  listAll(@Query('status') status: string, @Request() req: Req) {
    return this.svc.listAll(req.user, status);
  }

  @Get(':id')
  getOne(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getOne(id, req.user);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateProcessDto, @Request() req: Req) {
    return this.svc.create(dto, req.user);
  }

  @Post('formar-grupo')
  @HttpCode(HttpStatus.CREATED)
  formarGrupo(@Body() dto: FormarGrupoDto, @Request() req: Req) {
    return this.svc.formarGrupo(dto, req.user);
  }

  // Candidato: ver el grupo de un código y unirse.
  @Post('unirse/vista-previa')
  @HttpCode(HttpStatus.OK)
  vistaPreviaCodigo(@Body() dto: UnirseGrupoDto, @Request() req: Req) {
    return this.svc.vistaPreviaCodigo(req.user, dto.codigo);
  }

  @Post('unirse')
  @HttpCode(HttpStatus.CREATED)
  unirseConCodigo(@Body() dto: UnirseGrupoDto, @Request() req: Req) {
    return this.svc.unirseConCodigo(req.user, dto.codigo);
  }

  // Acciones en lote de la pestaña Participantes del grupo (administración).
  @Post('mover-grupo')
  @HttpCode(HttpStatus.OK)
  moverDeGrupo(@Body() dto: MoverGrupoDto, @Request() req: Req) {
    return this.svc.moverDeGrupo(dto, req.user);
  }

  @Post('inscripcion')
  @HttpCode(HttpStatus.OK)
  cambiarInscripcion(@Body() dto: InscripcionDto, @Request() req: Req) {
    return this.svc.cambiarInscripcion(dto, req.user);
  }

  @Post(':id/cancel')
  cancelProcess(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.cancelProcess(id, req.user);
  }

  @Post(':id/enable-candidate')
  enableForCandidate(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.enableForCandidate(id, req.user);
  }

  @Post('delete-group')
  deleteCancelledGroup(@Body() dto: DeleteGroupDto, @Request() req: Req) {
    return this.svc.deleteCancelledGroup(dto, req.user);
  }
}
