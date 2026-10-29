import { Module } from '@nestjs/common';
import { EstandaresController } from './estandares.controller';
import { PublicEstandaresController } from './public-estandares.controller';
import { EstandaresService } from './estandares.service';
import { SupabaseModule } from '../supabase/supabase.module';

@Module({
  imports: [SupabaseModule],
  controllers: [EstandaresController, PublicEstandaresController],
  providers: [EstandaresService],
  exports: [EstandaresService],
})
export class EstandaresModule {}
