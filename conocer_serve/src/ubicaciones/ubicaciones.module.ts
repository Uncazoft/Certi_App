import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { PostaliService } from './postali.service';
import { UbicacionesController } from './ubicaciones.controller';
import { UbicacionesService } from './ubicaciones.service';

@Module({
  imports: [SupabaseModule],
  controllers: [UbicacionesController],
  providers: [PostaliService, UbicacionesService],
  exports: [UbicacionesService],
})
export class UbicacionesModule {}
