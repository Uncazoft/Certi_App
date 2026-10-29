import { IsString, IsOptional, IsUUID, IsNumber, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';

/** Mismos campos que CreateCourseDto, todos opcionales (PATCH /courses/:id). */
export class UpdateCourseDto {
  @IsOptional() @IsString() @MinLength(3)
  name?: string;

  @IsOptional() @IsString() @MinLength(2)
  code?: string;

  @IsOptional() @IsString()
  description?: string;

  @IsOptional() @IsUUID()
  program_id?: string;

  @IsOptional() @IsUUID()
  estandar_id?: string;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(1)
  duration_hours?: number;

  @IsOptional() @IsString()
  modality?: string;
}
