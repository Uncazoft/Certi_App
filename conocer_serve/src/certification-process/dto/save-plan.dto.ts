import { IsOptional, IsString, IsObject, IsDateString } from 'class-validator';

export class SavePlanDto {
  @IsOptional() @IsDateString()
  planned_start?: string;

  @IsOptional() @IsDateString()
  planned_end?: string;

  @IsOptional() @IsString()
  location?: string;

  @IsOptional() @IsString()
  modality?: string;

  @IsOptional() @IsObject()
  criteria?: Record<string, unknown>;

  @IsOptional() @IsString()
  observations?: string;

  // El evaluador guarda en 'borrador'; con submit=true pasa a 'propuesto' y
  // espera a que el candidato lo acepte ("Estoy de acuerdo").
  @IsOptional()
  submit?: boolean;
}
