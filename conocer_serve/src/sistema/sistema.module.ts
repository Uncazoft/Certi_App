import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { SistemaController } from './sistema.controller';
import { SistemaService } from './sistema.service';

@Module({
  imports: [SupabaseModule],
  controllers: [SistemaController],
  providers: [SistemaService],
})
export class SistemaModule {}
