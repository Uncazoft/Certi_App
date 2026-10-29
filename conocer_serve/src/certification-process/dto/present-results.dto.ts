import { IsBoolean, IsOptional, IsString } from 'class-validator';

/**
 * El evaluador presenta los resultados. Si el candidato estuvo presente y
 * ya manifestó su conformidad, se puede registrar aquí; si no, el candidato
 * la manifiesta desde su expediente (RespondResultsDto).
 */
export class PresentResultsDto {
  @IsOptional()
  @IsBoolean()
  participant_accepted?: boolean;

  @IsOptional()
  @IsString()
  observations?: string;
}
