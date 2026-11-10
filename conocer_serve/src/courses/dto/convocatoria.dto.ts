import { IsString, IsOptional, IsDateString, IsBoolean, MinLength, MaxLength } from 'class-validator';

export class CreateConvocatoriaDto {
  @IsString() @MinLength(3) @MaxLength(120)
  nombre: string;

  @IsOptional() @IsString() @MaxLength(500)
  descripcion?: string;

  @IsOptional() @IsDateString()
  inicio?: string;

  @IsOptional() @IsDateString()
  fin?: string;
}

export class UpdateConvocatoriaDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(120)
  nombre?: string;

  @IsOptional() @IsString() @MaxLength(500)
  descripcion?: string;

  @IsOptional() @IsDateString()
  inicio?: string;

  @IsOptional() @IsDateString()
  fin?: string;

  @IsOptional() @IsBoolean()
  archivada?: boolean;
}
