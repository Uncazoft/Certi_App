import {
  Controller, Get, Post, Patch, Delete,
  Body, Param, Query, Request, UseGuards,
  HttpCode, HttpStatus, ParseUUIDPipe,
} from '@nestjs/common';
import { CoursesService } from './courses.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateProgramDto } from './dto/create-program.dto';
import { CreateCourseDto } from './dto/create-course.dto';
import { UpdateCourseDto } from './dto/update-course.dto';
import { UpdateProgramDto } from './dto/update-program.dto';
import { CreateGroupDto } from './dto/create-group.dto';
import { UpdateGroupDto } from './dto/update-group.dto';
import { ArchiveGroupDto } from './dto/archive-group.dto';
import { CreateConvocatoriaDto, UpdateConvocatoriaDto } from './dto/convocatoria.dto';
import { CreateSessionDto, UpdateSessionDto, AsistenciaSesionDto } from './dto/create-session.dto';

interface Req extends Request {
  user: { id: string; role: string };
}

@Controller()
@UseGuards(JwtAuthGuard)
export class CoursesController {
  constructor(private readonly svc: CoursesService) {}

  // ────────────────── PROGRAMS ────────────────────────────────────────────────
  @Get('programs')
  listPrograms(@Request() req: Req) { return this.svc.listPrograms(req.user); }

  @Post('programs')
  @HttpCode(HttpStatus.CREATED)
  createProgram(@Body() dto: CreateProgramDto, @Request() req: Req) {
    return this.svc.createProgram(dto, req.user);
  }

  @Patch('programs/:id')
  updateProgram(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProgramDto,
    @Request() req: Req,
  ) { return this.svc.updateProgram(id, dto, req.user); }

  @Delete('programs/:id')
  deleteProgram(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.deleteProgram(id, req.user);
  }

  // ────────────────── COURSES ─────────────────────────────────────────────────
  @Get('courses')
  listCourses(@Request() req: Req) { return this.svc.listCourses(req.user); }

  @Get('courses/:id')
  getCourse(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) { return this.svc.getCourse(id, req.user); }

  @Get('courses/:id/eligible-evaluators')
  getEligibleEvaluators(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.getEligibleEvaluators(id, req.user);
  }

  @Post('courses')
  @HttpCode(HttpStatus.CREATED)
  createCourse(@Body() dto: CreateCourseDto, @Request() req: Req) {
    return this.svc.createCourse(dto, req.user);
  }

  @Patch('courses/:id')
  updateCourse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCourseDto,
    @Request() req: Req,
  ) { return this.svc.updateCourse(id, dto, req.user); }

  @Patch('courses/:id/toggle-active')
  toggleCourse(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.toggleCourseActive(id, req.user);
  }

  @Delete('courses/:id')
  deleteCourse(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.deleteCourse(id, req.user);
  }

  // ────────────────── GROUPS ──────────────────────────────────────────────────
  @Get('groups')
  listGroups(@Query('course_id') courseId: string, @Request() req: Req) {
    return this.svc.listGroups(courseId ?? null, req.user);
  }

  @Post('groups')
  @HttpCode(HttpStatus.CREATED)
  createGroup(@Body() dto: CreateGroupDto, @Request() req: Req) {
    return this.svc.createGroup(dto, req.user);
  }

  @Patch('groups/:id')
  updateGroup(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGroupDto,
    @Request() req: Req,
  ) { return this.svc.updateGroup(id, { ...dto }, req.user); }

  @Post('groups/:id/codigo')
  @HttpCode(HttpStatus.OK)
  generarCodigo(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.generarCodigo(id, req.user);
  }

  @Post('groups/:id/archivar')
  archiveGroup(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ArchiveGroupDto,
    @Request() req: Req,
  ) { return this.svc.archiveGroup(id, dto.archivar, req.user); }

  @Delete('groups/:id')
  deleteGroup(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.deleteGroup(id, req.user);
  }

  // ────────────────── CONVOCATORIAS ───────────────────────────────────────────
  @Get('convocatorias')
  listConvocatorias(@Request() req: Req) { return this.svc.listConvocatorias(req.user); }

  @Post('convocatorias')
  @HttpCode(HttpStatus.CREATED)
  createConvocatoria(@Body() dto: CreateConvocatoriaDto, @Request() req: Req) {
    return this.svc.createConvocatoria(dto, req.user);
  }

  @Patch('convocatorias/:id')
  updateConvocatoria(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateConvocatoriaDto,
    @Request() req: Req,
  ) { return this.svc.updateConvocatoria(id, dto, req.user); }

  // ────────────────── SESSIONS ─────────────────────────────────────────────────
  @Get('sessions')
  listSessions(@Query('group_id', ParseUUIDPipe) groupId: string, @Request() req: Req) {
    return this.svc.listSessions(groupId, req.user);
  }

  // GET /groups/:id/sesiones — sesiones con conteo y % de asistencia por integrante
  @Get('groups/:id/sesiones')
  sesionesDeGrupo(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.sesionesDeGrupo(id, req.user);
  }

  @Patch('sessions/:id')
  updateSession(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSessionDto, @Request() req: Req) {
    return this.svc.updateSession(id, dto, req.user);
  }

  @Get('sessions/:id/asistencia')
  listaDeSesion(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.listaDeSesion(id, req.user);
  }

  @Post('sessions/:id/asistencia')
  @HttpCode(HttpStatus.OK)
  registrarAsistencia(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AsistenciaSesionDto, @Request() req: Req) {
    return this.svc.registrarAsistenciaSesion(id, dto, req.user);
  }

  @Post('sessions')
  @HttpCode(HttpStatus.CREATED)
  createSession(@Body() dto: CreateSessionDto, @Request() req: Req) {
    return this.svc.createSession(dto, req.user);
  }

  @Delete('sessions/:id')
  deleteSession(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.deleteSession(id, req.user);
  }
}
