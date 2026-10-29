import {
  IsString, IsOptional, IsBoolean, IsInt, IsNumber, Min, MinLength,
  IsArray, ValidateNested, IsDateString,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ElementoDto } from './create-estandar.dto';

/** Mismos campos que CreateEstandarDto, todos opcionales (PATCH /estandares/:id). */
export class UpdateEstandarDto {
  @IsOptional() @IsString() @MinLength(1)
  codigo?: string;

  @IsOptional() @IsString() @MinLength(3)
  nombre?: string;

  @IsOptional() @IsString()
  categoria?: string;

  @IsOptional() @IsInt() @Min(1)
  version?: number;

  @IsOptional() @IsBoolean()
  vigente?: boolean;

  @IsOptional() @IsDateString()
  fecha_dof?: string | null;

  @IsOptional() @IsString()
  nivel?: string | null;

  @IsOptional() @IsString()
  proposito?: string | null;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  puntaje_minimo?: number | null;

  @IsOptional() @IsString()
  url_estandar?: string | null;

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ElementoDto)
  elementos?: ElementoDto[];
}
