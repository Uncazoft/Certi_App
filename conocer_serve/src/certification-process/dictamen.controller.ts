import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DictamenService } from './dictamen.service';
import { DictamenDecisionDto, ReposicionDto } from './dto/dictamen.dto';

interface Req extends Request {
  user: { id: string; role: string; email: string };
}

@Controller()
@UseGuards(JwtAuthGuard)
export class DictamenController {
  constructor(private readonly svc: DictamenService) {}

  @Get('dictamen/pendientes')
  listPending(@Request() req: Req) {
    return this.svc.listPending(req.user);
  }

  @Get('certification-process/:id/dictamen')
  get(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.get(id, req.user);
  }

  @Post('certification-process/:id/dictamen')
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DictamenDecisionDto, @Request() req: Req) {
    return this.svc.decide(id, dto, req.user);
  }

  @Post('certification-process/:id/dictamen/reposicion')
  reponer(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReposicionDto, @Request() req: Req) {
    return this.svc.reponer(id, dto, req.user);
  }
}
