import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { EvidenciaGrupoController } from './evidencia-grupo.controller';
import { EvidenciaGrupoService } from './evidencia-grupo.service';

@Module({
  imports: [SupabaseModule, AuditLogsModule],
  controllers: [EvidenciaGrupoController],
  providers: [EvidenciaGrupoService],
  exports: [EvidenciaGrupoService],
})
export class EvidenciaGrupoModule {}
