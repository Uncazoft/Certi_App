import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req, Request, UseGuards } from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { QuoteRequestsService } from './quote-requests.service';
import { CreateQuoteRequestDto, UpdateQuoteRequestDto } from './dto/create-quote-request.dto';

interface AuthReq extends Request {
  user: { id: string; role: string };
}

@Controller()
export class QuoteRequestsController {
  constructor(private readonly svc: QuoteRequestsService) {}

  /** Público a propósito: lo envía quien todavía no tiene cuenta. */
  @Post('public/quote-requests')
  create(@Body() dto: CreateQuoteRequestDto, @Req() req: ExpressRequest) {
    return this.svc.create(dto, req.ip ?? 'desconocida');
  }

  @Get('quote-requests')
  @UseGuards(JwtAuthGuard)
  list(@Request() req: AuthReq) {
    return this.svc.list(req.user);
  }

  @Patch('quote-requests/:id')
  @UseGuards(JwtAuthGuard)
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateQuoteRequestDto, @Request() req: AuthReq) {
    return this.svc.setStatus(id, dto.status, req.user);
  }
}
