import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/** El candidato acepta el plan (y lo firma él mismo, en este momento) o pide cambios. */
export class RespondPlanDto {
  @IsBoolean()
  accepted: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  comentarios?: string;

  /** Firma dibujada al aceptar: se exige solo si acepta. */
  @IsOptional()
  @IsString()
  @MaxLength(400000)
  firma?: string;
}
