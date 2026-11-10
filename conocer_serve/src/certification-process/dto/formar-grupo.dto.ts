import {
  IsUUID, IsOptional, IsArray, ArrayMinSize, IsString, MinLength, MaxLength,
  IsIn, IsDateString, IsInt, Min, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { MODALIDADES_GRUPO } from '../../courses/dto/create-group.dto';

/** Datos del grupo que se crea al formar (si no se elige uno existente). */
export class NuevoGrupoDto {
  @IsString() @MinLength(3) @MaxLength(120)
  name: string;

  @IsOptional() @IsString() @MaxLength(200)
  sede?: string;

  @IsOptional() @IsIn(MODALIDADES_GRUPO)
  modalidad?: string;

  @IsOptional() @IsString() @MaxLength(200)
  horario?: string;

  @IsOptional() @IsDateString()
  start_date?: string;

  @IsOptional() @IsDateString()
  end_date?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  capacity?: number;

  @IsOptional() @IsUUID()
  convocatoria_id?: string;
}

export class FormarGrupoDto {
  @IsUUID()
  estandar_id: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  ficha_ids: string[];

  @IsUUID()
  course_id: string;

  /** Agregar a un grupo que ya existe… */
  @IsOptional()
  @IsUUID()
  group_id?: string;

  /** …o crear uno nuevo con estos datos. */
  @IsOptional()
  @ValidateNested()
  @Type(() => NuevoGrupoDto)
  nuevo_grupo?: NuevoGrupoDto;

  @IsUUID()
  evaluator_id: string;
}
