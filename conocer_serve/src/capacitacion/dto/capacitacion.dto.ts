import {
  IsString, IsOptional, IsUUID, IsIn, IsInt, Min, Max, MinLength, MaxLength, IsBoolean, IsDateString,
  IsArray, ArrayMinSize, ArrayMaxSize, IsUrl, ValidateIf, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/** Una capacitación es presencial o en línea, nunca las dos. */
export const MODALIDADES_CURSO = ['presencial', 'en_linea'] as const;
export type ModalidadCurso = (typeof MODALIDADES_CURSO)[number];
export const TIPOS_ITEM = ['texto', 'enlace', 'video', 'archivo'] as const;

export class CrearCursoDto {
  @IsString() @MinLength(3) @MaxLength(160)
  name: string;

  /** Clave del curso; debe ser distinta de la clave del curso de certificación del mismo estándar. */
  @IsString() @MinLength(2) @MaxLength(40)
  code: string;

  @IsUUID()
  estandar_id: string;

  @IsIn(MODALIDADES_CURSO)
  modalidad: ModalidadCurso;

  @IsOptional() @IsString() @MaxLength(2000)
  description?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000)
  duration_hours?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100)
  asistencia_minima?: number;
}

/** La modalidad no se cambia después de crear el curso. */
export class EditarCursoDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(160)
  name?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  description?: string | null;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000)
  duration_hours?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100)
  asistencia_minima?: number;

  @IsOptional() @IsBoolean()
  publicado?: boolean;
}

export class SeccionDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160)
  titulo?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  resumen?: string | null;

  @IsOptional() @IsBoolean()
  visible?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  orden?: number;
}

export class ContenidoItemDto {
  /** Solo para tipo texto. Se muestra como texto plano (nunca como HTML). */
  @IsOptional() @IsString() @MaxLength(20000)
  texto?: string;

  /** Enlace, video o archivo: dirección https. */
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }, { message: 'La dirección debe empezar con https://' })
  url?: string;

  @IsOptional() @IsString() @MaxLength(1000)
  descripcion?: string;
}

export class ItemDto {
  @IsOptional() @IsIn(TIPOS_ITEM)
  tipo?: (typeof TIPOS_ITEM)[number];

  @IsOptional() @IsString() @MinLength(2) @MaxLength(160)
  titulo?: string;

  @IsOptional() @ValidateNested() @Type(() => ContenidoItemDto)
  contenido?: ContenidoItemDto;

  @IsOptional() @IsBoolean()
  requerido?: boolean;

  @IsOptional() @IsBoolean()
  visible?: boolean;

  @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString()
  disponible_desde?: string | null;

  @IsOptional() @IsBoolean()
  requiere_anterior?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  orden?: number;
}

export class GrupoCapacitacionDto {
  @IsString() @MinLength(3) @MaxLength(120)
  name: string;

  @IsOptional() @IsString() @MaxLength(200)
  sede?: string;

  @IsOptional() @IsString() @MaxLength(200)
  horario?: string;

  @IsOptional() @IsDateString()
  start_date?: string;

  @IsOptional() @IsDateString()
  end_date?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  capacity?: number;

  /** Instructor (un evaluador); opcional. */
  @IsOptional() @IsUUID()
  evaluator_id?: string;
}

export class InscribirDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(300)
  @IsUUID('4', { each: true })
  user_ids: string[];
}

export class MarcarItemDto {
  @IsBoolean()
  hecho: boolean;
}
