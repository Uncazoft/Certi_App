import {
  IsString, IsOptional, IsBoolean, IsInt, IsNumber, Min, MinLength,
  IsArray, ValidateNested, IsDateString,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ElementoDto {
  @IsInt() @Min(1)
  numero: number;

  @IsString() @MinLength(1)
  nombre: string;
}

export class CreateEstandarDto {
  @IsString() @MinLength(1)
  codigo: string;

  @IsString() @MinLength(3)
  nombre: string;

  @IsOptional() @IsString()
  categoria?: string;

  @IsOptional() @IsInt() @Min(1)
  version?: number;

  @IsOptional() @IsBoolean()
  vigente?: boolean;

  // ── Ficha técnica del EC ──────────────────────────────────────────────
  @IsOptional() @IsDateString()
  fecha_dof?: string | null;

  @IsOptional() @IsString()
  nivel?: string | null;

  @IsOptional() @IsString()
  proposito?: string | null;

  /** Suma mínima de pesos del IEC para ser declarado COMPETENTE. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  puntaje_minimo?: number | null;

  @IsOptional() @IsString()
  url_estandar?: string | null;

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ElementoDto)
  elementos?: ElementoDto[];
}
