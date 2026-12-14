import { IsString, IsOptional, IsInt, Min, MinLength, IsIn, IsUrl, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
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

  /**
   * Cuestionario: liga de un formulario en línea (Google Forms, Microsoft Forms…)
   * para contestarlo a distancia cuando la evaluación no es presencial.
   * Vacío = sin liga (se aplica presencial en la app).
   */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }, { message: 'La liga del cuestionario debe ser una dirección https:// completa.' })
  @MaxLength(500)
  url_formulario?: string | null;
}
