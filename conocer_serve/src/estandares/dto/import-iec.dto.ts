import {
  IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Min, MinLength,
  ValidateNested, ArrayMinSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { INSTRUMENTO_TIPOS } from './create-guia.dto';
import type { InstrumentoTipo } from './create-guia.dto';

export class ImportReactivoDto {
  @IsString() @MinLength(1)
  codigo_reactivo: string;

  @IsString() @MinLength(1)
  descripcion: string;

  @Type(() => Number) @IsNumber() @Min(0)
  peso: number;

  @IsOptional() @IsString()
  criterio?: string;

  @IsOptional() @IsBoolean()
  es_actitud_valor?: boolean;
}

export class ImportInstrumentoDto {
  @IsString() @MinLength(1)
  titulo: string;

  @IsIn(INSTRUMENTO_TIPOS)
  tipo: InstrumentoTipo;

  @IsOptional() @IsString()
  producto?: string | null;

  @IsOptional() @IsInt() @Min(1)
  elemento?: number | null;

  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ImportReactivoDto)
  reactivos: ImportReactivoDto[];
}

/** Carga del Instrumento de Evaluación (IEC) desde el Excel del estándar. */
export class ImportIecDto {
  /** true: sustituye el instrumento actual del estándar; false: lo agrega al final. */
  @IsBoolean()
  replace: boolean;

  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ImportInstrumentoDto)
  instrumentos: ImportInstrumentoDto[];

  /** Criterio → retroalimentación (hoja "Catálogos" del Excel), para la cédula. */
  @IsOptional() @IsObject()
  retroalimentacion?: Record<string, string>;
}
