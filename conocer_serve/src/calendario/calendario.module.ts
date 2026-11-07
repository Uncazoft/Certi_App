import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { CalendarioController } from './calendario.controller';
import { CalendarioService } from './calendario.service';

/** Calendario de evaluaciones (.ics) y recordatorios automáticos al candidato. */
@Module({
  imports: [SupabaseModule],
  controllers: [CalendarioController],
  providers: [CalendarioService],
})
export class CalendarioModule {}
