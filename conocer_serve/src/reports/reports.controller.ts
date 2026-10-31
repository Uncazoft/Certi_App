import { Controller, Get, Header, Param, ParseUUIDPipe, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ReportsService } from './reports.service';

interface Req extends Request {
  user: { id: string; role: string; email: string };
}

@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  @Get('summary')
  summary(@Request() req: Req) {
    return this.svc.summary(req.user);
  }

  @Get('processes.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="informe-procesos.csv"')
  processesCsv(@Request() req: Req) {
    return this.svc.processesCsv(req.user);
  }

  @Get('photos')
  photos(@Request() req: Req) {
    return this.svc.photos(req.user);
  }

  @Get('processes/:id/backup')
  backup(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return this.svc.backup(id, req.user);
  }
}
