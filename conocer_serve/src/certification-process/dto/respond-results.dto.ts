import { IsBoolean, IsOptional, IsString, IsObject } from 'class-validator';

/** El candidato revisa su cédula, manifiesta su conformidad y responde la encuesta. */
export class RespondResultsDto {
  @IsBoolean()
  accepted: boolean;

  @IsOptional()
  @IsString()
  comments?: string;

  @IsOptional()
  @IsObject()
  survey?: Record<string, unknown>;
}
