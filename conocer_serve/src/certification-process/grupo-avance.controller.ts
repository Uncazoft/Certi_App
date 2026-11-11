import { Controller, Get, Param, ParseUUIDPipe, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GrupoAvanceService } from './grupo-avance.service';
import { JwtUser } from './certification-process.service';

interface Req extends Request { user: JwtUser }

/** Vista del grupo para el evaluador: etapas abiertas y avance de cada candidato. */
@Controller('certification-process/grupos')
@UseGuards(JwtAuthGuard)
export class GrupoAvanceController {
  constructor(private readonly svc: GrupoAvanceService) {}

  @Get(':groupId/avance')
  avance(@Param('groupId', ParseUUIDPipe) groupId: string, @Request() req: Req) {
    return this.svc.avance(groupId, req.user);
  }
}
