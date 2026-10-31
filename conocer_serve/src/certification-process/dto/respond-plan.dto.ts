import { IsBoolean, IsOptional, IsString } from 'class-validator';

/**
 * El candidato acepta o pide cambios al plan. No firma de nuevo: la firma de su
 * Carta de Solicitud de Interés respalda el Plan, el Instrumento y la Cédula.
 */
export class RespondPlanDto {
  @IsBoolean()
  accepted: boolean;

  @IsOptional()
  @IsString()
  comentarios?: string;
}
