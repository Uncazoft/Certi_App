import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { ParticipantsModule } from '../participants/participants.module';
import { PdfModule } from '../pdf/pdf.module';
import { CapacitacionController } from './capacitacion.controller';
import { CapacitacionService } from './capacitacion.service';

@Module({
  imports: [SupabaseModule, ParticipantsModule, PdfModule],
  controllers: [CapacitacionController],
  providers: [CapacitacionService],
})
export class CapacitacionModule {}
