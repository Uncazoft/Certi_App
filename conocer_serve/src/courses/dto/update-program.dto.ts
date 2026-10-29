import { IsString, IsOptional, MinLength } from 'class-validator';

/** Mismos campos que CreateProgramDto, todos opcionales (PATCH /programs/:id). */
export class UpdateProgramDto {
  @IsOptional() @IsString() @MinLength(3)
  name?: string;

  @IsOptional() @IsString()
  description?: string;
}
