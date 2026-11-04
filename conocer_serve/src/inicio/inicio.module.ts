import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { InicioController } from './inicio.controller';
import { InicioService } from './inicio.service';

@Module({
  imports: [SupabaseModule],
  controllers: [InicioController],
  providers: [InicioService],
})
export class InicioModule {}
