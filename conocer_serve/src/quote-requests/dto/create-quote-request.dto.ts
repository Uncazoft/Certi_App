import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateQuoteRequestDto {
  @IsString() @MinLength(2) @MaxLength(150)
  nombre: string;

  @IsEmail() @MaxLength(200)
  correo: string;

  @IsOptional() @IsString() @MaxLength(30)
  telefono?: string;

  @IsOptional() @IsString() @MaxLength(200)
  organizacion?: string;

  @IsOptional() @IsString() @MaxLength(200)
  estandar?: string;

  @IsOptional() @IsInt() @Min(1) @Max(100000)
  participantes?: number;

  @IsOptional() @IsString() @MaxLength(2000)
  mensaje?: string;

  @IsBoolean()
  acepta_privacidad: boolean;

  // Campo oculto en el formulario: solo lo llenan los bots.
  @IsOptional() @IsString() @MaxLength(200)
  website?: string;
}

export class UpdateQuoteRequestDto {
  @IsIn(['nueva', 'atendida'])
  status: 'nueva' | 'atendida';
}
