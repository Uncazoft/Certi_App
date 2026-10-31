import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { EvaluatorDocumentsController } from './evaluator-documents.controller';
import { EvaluatorDocumentsService } from './evaluator-documents.service';

@Module({
  imports: [SupabaseModule],
  controllers: [EvaluatorDocumentsController],
  providers: [EvaluatorDocumentsService],
})
export class EvaluatorDocumentsModule {}
