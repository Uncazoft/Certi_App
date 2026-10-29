import { IsString, IsOptional, IsInt, Min, MinLength, IsIn } from 'class-validator';
import { INSTRUMENTO_TIPOS } from './create-guia.dto';
import type { InstrumentoTipo } from './create-guia.dto';

/** Mismos campos que CreateGuiaDto, todos opcionales (PATCH /guias/:id). */
export class UpdateGuiaDto {
  @IsOptional() @IsString() @MinLength(1)
  titulo?: string;

  @IsOptional() @IsString()
  instrucciones?: string;

  @IsOptional() @IsInt() @Min(1)
  orden?: number;

  @IsOptional() @IsIn(INSTRUMENTO_TIPOS)
  tipo?: InstrumentoTipo;

  @IsOptional() @IsString()
  producto?: string | null;

  @IsOptional() @IsInt() @Min(1)
  elemento?: number | null;
}
