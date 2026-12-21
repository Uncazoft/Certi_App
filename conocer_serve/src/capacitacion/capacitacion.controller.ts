import { dispositionPdf, nombreArchivoPdf } from '../pdf/nombre-archivo';
import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, Request, Res, UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import * as QRCode from 'qrcode';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PdfService } from '../pdf/pdf.service';
import { CapacitacionService } from './capacitacion.service';
import {
  CrearCursoDto, EditarCursoDto, GrupoCapacitacionDto, InscribirDto, ItemDto, MarcarItemDto, SeccionDto,
} from './dto/capacitacion.dto';

interface Req extends Request {
  user: { id: string; role: string; email: string };
}

const fechaLarga = (f: string | null) => {
  if (!f) return '';
  const [a, m, d] = f.slice(0, 10).split('-').map(Number);
  return new Date(a, m - 1, d).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
};

/** Cursos de capacitación (presencial o en línea) y constancias de participación. */
@Controller()
@UseGuards(JwtAuthGuard)
export class CapacitacionController {
  constructor(private readonly svc: CapacitacionService, private readonly pdf: PdfService) {}

  // ── Administración: cursos ──
  @Get('capacitacion/cursos')
  listar(@Request() req: Req) { return this.svc.listarCursos(req.user); }

  @Post('capacitacion/cursos')
  @HttpCode(HttpStatus.CREATED)
  crear(@Body() dto: CrearCursoDto, @Request() req: Req) { return this.svc.crearCurso(dto, req.user); }

  @Get('capacitacion/cursos/:id')
  detalle(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) { return this.svc.detalleCurso(id, req.user); }

  @Patch('capacitacion/cursos/:id')
  editar(@Param('id', ParseUUIDPipe) id: string, @Body() dto: EditarCursoDto, @Request() req: Req) { return this.svc.editarCurso(id, dto, req.user); }

  // ── Administración: contenido en línea ──
  @Post('capacitacion/cursos/:id/secciones')
  @HttpCode(HttpStatus.CREATED)
  crearSeccion(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SeccionDto, @Request() req: Req) { return this.svc.crearSeccion(id, dto, req.user); }

  @Patch('capacitacion/secciones/:id')
  editarSeccion(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SeccionDto, @Request() req: Req) { return this.svc.editarSeccion(id, dto, req.user); }

  @Delete('capacitacion/secciones/:id')
  borrarSeccion(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) { return this.svc.borrarSeccion(id, req.user); }

  @Post('capacitacion/secciones/:id/items')
  @HttpCode(HttpStatus.CREATED)
  crearItem(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ItemDto, @Request() req: Req) { return this.svc.crearItem(id, dto, req.user); }

  @Patch('capacitacion/items/:id')
  editarItem(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ItemDto, @Request() req: Req) { return this.svc.editarItem(id, dto, req.user); }

  @Delete('capacitacion/items/:id')
  borrarItem(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) { return this.svc.borrarItem(id, req.user); }

  // ── Administración: grupos, inscripciones y constancias ──
  @Post('capacitacion/cursos/:id/grupos')
  @HttpCode(HttpStatus.CREATED)
  crearGrupo(@Param('id', ParseUUIDPipe) id: string, @Body() dto: GrupoCapacitacionDto, @Request() req: Req) { return this.svc.crearGrupo(id, dto, req.user); }

  @Get('capacitacion/candidatos')
  candidatos(@Query('q') q: string, @Request() req: Req) { return this.svc.buscarCandidatos(q, req.user); }

  @Get('capacitacion/grupos/:id/participantes')
  participantes(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) { return this.svc.participantesDeGrupo(id, req.user); }

  @Post('capacitacion/grupos/:id/inscribir')
  @HttpCode(HttpStatus.OK)
  inscribir(@Param('id', ParseUUIDPipe) id: string, @Body() dto: InscribirDto, @Request() req: Req) { return this.svc.inscribir(id, dto, req.user); }

  @Post('capacitacion/grupos/:id/constancias')
  @HttpCode(HttpStatus.OK)
  emitir(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) { return this.svc.emitirConstancias(id, req.user); }

  @Delete('capacitacion/inscripciones/:id')
  baja(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) { return this.svc.darDeBaja(id, req.user); }

  // ── Candidato ──
  @Get('capacitacion/mis-cursos')
  misCursos(@Request() req: Req) { return this.svc.misCursos(req.user); }

  @Get('capacitacion/mis-cursos/:id')
  miCurso(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) { return this.svc.miCurso(id, req.user); }

  @Post('capacitacion/items/:id/progreso')
  @HttpCode(HttpStatus.OK)
  marcar(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MarcarItemDto, @Request() req: Req) { return this.svc.marcarItem(id, dto.hecho, req.user); }

  // ── PDF de la constancia de participación ──
  @Get('pdf/constancia/:enrollmentId')
  async constanciaPdf(@Param('enrollmentId', ParseUUIDPipe) id: string, @Request() req: Req, @Res() res: Response) {
    const d = await this.svc.datosConstancia(id, req.user);
    const qr = await QRCode.toDataURL(d.url, { margin: 1, width: 240 });
    const buffer = await this.pdf.generate({
      pageSize: 'LETTER', pageOrientation: 'landscape', pageMargins: [60, 50, 60, 50],
      content: [
        { text: 'CONSTANCIA DE PARTICIPACIÓN', style: 'titulo' },
        { text: 'Se otorga la presente a', style: 'suave', margin: [0, 24, 0, 6] },
        { text: d.nombre, style: 'nombre' },
        { text: 'por su participación en la capacitación', style: 'suave', margin: [0, 18, 0, 6] },
        { text: d.curso, style: 'curso' },
        {
          text: [
            d.modalidad === 'en_linea' ? 'Modalidad en línea' : 'Modalidad presencial',
            d.horas ? ` · ${d.horas} ${d.horas === 1 ? 'hora' : 'horas'}` : '',
            d.inicio || d.fin ? ` · ${fechaLarga(d.inicio)}${d.fin ? ' al ' + fechaLarga(d.fin) : ''}` : '',
            ` · Grupo ${d.grupo}`,
          ].join(''),
          style: 'suave', margin: [0, 8, 0, 0],
        },
        {
          margin: [0, 36, 0, 0],
          columns: [
            { width: '*', stack: [
              { text: `Folio: ${d.folio}`, bold: true },
              { text: `Emitida el ${fechaLarga(d.emitida_at)}`, margin: [0, 4, 0, 0] },
              { text: `Verifícala en ${d.url}`, fontSize: 8, color: '#475569', margin: [0, 10, 0, 0] },
              { text: 'Esta constancia acredita la participación en una capacitación. No es un certificado de competencia CONOCER.', fontSize: 8, color: '#475569', margin: [0, 6, 0, 0] },
            ] },
            { width: 110, image: qr, fit: [110, 110] },
          ],
        },
      ],
      styles: {
        titulo: { fontSize: 24, bold: true, alignment: 'center', color: '#0f172a' },
        nombre: { fontSize: 26, bold: true, alignment: 'center', color: '#0a2a5c' },
        curso: { fontSize: 18, bold: true, alignment: 'center', color: '#0f172a' },
        suave: { fontSize: 12, alignment: 'center', color: '#334155' },
      },
      defaultStyle: { fontSize: 10 },
    });
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': dispositionPdf(nombreArchivoPdf('Constancia de participación', d.curso, d.nombre)),
      'Content-Length': buffer.length,
    }).end(buffer);
  }
}
