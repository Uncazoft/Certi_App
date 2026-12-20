import { IsBoolean, IsDateString, IsOptional, IsString, IsObject, MaxLength } from 'class-validator';

/** El candidato revisa su cédula, manifiesta su conformidad y responde la encuesta. */
export class RespondResultsDto {
  @IsBoolean()
  accepted: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  comments?: string;

  @IsOptional()
  @IsObject()
  survey?: Record<string, unknown>;

  @IsOptional()
  @IsDateString()
  survey_fecha?: string;

  @IsOptional()
  @IsString()
  survey_firma?: string;

  /** Firma del Instrumento de Evaluación, dibujada aquí. */
  @IsString()
  @MaxLength(400000)
  firma_instrumento: string;

  /** Firma de la Cédula de Evaluación, dibujada aquí (aparte de la del instrumento). */
  @IsString()
  @MaxLength(400000)
  firma_cedula: string;
}
