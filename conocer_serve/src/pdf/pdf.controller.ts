// ============================================================
// pdf/pdf.controller.ts
// GET  /api/pdf/ficha-registro/me  → PDF propio (cualquier rol)
// GET  /api/pdf/ficha-registro/:userId → PDF de otro usuario (solo admin)
// ============================================================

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
} from '@nestjs/common';
import type { Response, Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PdfService } from './pdf.service';
import { SupabaseService } from '../supabase/supabase.service';

interface AuthReq extends Request {
  user: { id: string; role: string };
}

const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN_INSTITUCION', 'COORDINADOR'];

@Controller('pdf')
export class PdfController {
  constructor(
    private readonly pdfSvc: PdfService,
    private readonly supabase: SupabaseService,
  ) {}

  // ── Propio usuario ────────────────────────────────────────────
  @Get('ficha-registro/me')
  @UseGuards(JwtAuthGuard)
  async getMyFichaPdf(@Req() req: AuthReq, @Res() res: Response) {
    await this.streamFicha(req.user.id, res);
  }

  // ── Admin: PDF de cualquier usuario ───────────────────────────
  @Get('ficha-registro/:userId')
  @UseGuards(JwtAuthGuard)
  async getUserFichaPdf(
    @Param('userId') userId: string,
    @Req() req: AuthReq,
    @Res() res: Response,
  ) {
    if (!ADMIN_ROLES.includes(req.user.role)) {
      throw new ForbiddenException('No tienes permisos para acceder a esta ficha.');
    }
    await this.streamFicha(userId, res);
  }

  // ── Helper privado ────────────────────────────────────────────
  private async streamFicha(userId: string, res: Response) {
    const { data, error } = await this.supabase.admin
      .from('users')
      .select('full_name, ficha_registro_data, ficha_registro_submitted_at')
      .eq('id', userId)
      .single<{
        full_name: string;
        ficha_registro_data: Record<string, any> | null;
        ficha_registro_submitted_at: string | null;
      }>();

    if (error || !data) {
      throw new NotFoundException('Usuario no encontrado.');
    }

    if (!data.ficha_registro_data) {
      throw new NotFoundException('Este usuario no tiene una ficha de registro completada.');
    }

    const fechaRegistro = data.ficha_registro_submitted_at
      ? new Date(data.ficha_registro_submitted_at).toLocaleDateString('es-MX', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
      : '';

    const pdfBuffer = await this.pdfSvc.generateFichaRegistroPdf({
      ...data.ficha_registro_data,
      fechaRegistro,
    });

    const safeName = (data.full_name ?? 'ficha-registro')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, '-')
      .toLowerCase();

    res.status(HttpStatus.OK)
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${safeName}.pdf"`,
        'Content-Length': pdfBuffer.length,
      })
      .end(pdfBuffer);
  }
}
