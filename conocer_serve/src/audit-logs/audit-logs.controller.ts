import { Controller, Get, Header, Query, Request, UseGuards } from '@nestjs/common';
import { AuditLogsService } from './audit-logs.service';
import type { FiltrosAuditoria } from './audit-logs.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

interface Req extends Request {
  user: { id: string; role: string };
}

@Controller('audit-logs')
@UseGuards(JwtAuthGuard)
export class AuditLogsController {
  constructor(private readonly svc: AuditLogsService) {}

  // GET /audit-logs?limit&offset&accion&entidad&usuario&ip&desde&hasta
  @Get()
  list(@Query() filtros: FiltrosAuditoria, @Request() req: Req) {
    return this.svc.list(req.user, filtros);
  }

  // GET /audit-logs/export.csv — mismos filtros
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="auditoria.csv"')
  exportCsv(@Query() filtros: FiltrosAuditoria, @Request() req: Req) {
    return this.svc.exportCsv(req.user, filtros);
  }
}
