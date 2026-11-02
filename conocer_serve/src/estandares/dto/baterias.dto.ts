import { ArrayMinSize, IsArray, IsInt, IsString, IsUUID, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class BateriaOpcionDto {
  @IsString() @MinLength(1)
  id: string;

  @IsString() @MinLength(1)
  texto: string;
}

export class BateriaPreguntaDto {
  @IsInt() @Min(1)
  orden: number;

  @IsString() @MinLength(1)
  enunciado: string;

  @IsArray() @ArrayMinSize(2) @ValidateNested({ each: true }) @Type(() => BateriaOpcionDto)
  opciones: BateriaOpcionDto[];

  @IsString() @MinLength(1)
  correcta: string;
}

export class BateriaDto {
  @IsUUID()
  reactivo_id: string;

  /** Vacío: el reactivo se queda sin batería. */
  @IsArray() @ValidateNested({ each: true }) @Type(() => BateriaPreguntaDto)
  preguntas: BateriaPreguntaDto[];
}

export class GuardarBateriasDto {
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => BateriaDto)
  baterias: BateriaDto[];
}
