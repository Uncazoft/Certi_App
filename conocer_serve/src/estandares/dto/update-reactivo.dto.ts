import { IsString, IsOptional, IsBoolean, IsInt, IsNumber, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';

/** Mismos campos que CreateReactivoDto, todos opcionales (PATCH /reactivos/:id). */
export class UpdateReactivoDto {
  @IsOptional() @IsString() @MinLength(1)
  codigo_reactivo?: string;

  @IsOptional() @IsString() @MinLength(1)
  descripcion?: string;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  peso?: number;

  @IsOptional() @IsBoolean()
  es_actitud_valor?: boolean;

  @IsOptional() @IsInt() @Min(1)
  orden?: number;

  @IsOptional() @IsString()
  criterio?: string;
}
