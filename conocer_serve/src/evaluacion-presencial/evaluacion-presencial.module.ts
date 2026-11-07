import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { EvaluacionPresencialController } from './evaluacion-presencial.controller';
import { EvaluacionPresencialService } from './evaluacion-presencial.service';

/** Evaluación presencial: agenda del día, pase de lista y firma guardada del evaluador. */
@Module({
  imports: [SupabaseModule, AuditLogsModule],
  controllers: [EvaluacionPresencialController],
  providers: [EvaluacionPresencialService],
})
export class EvaluacionPresencialModule {}
