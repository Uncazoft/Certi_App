import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateQuoteRequestDto {
  @IsString() @MinLength(2) @MaxLength(150)
  nombre: string;

  @IsEmail() @MaxLength(200)
  correo: string;

  @IsOptional() @IsString() @MaxLength(30)
  telefono?: string;

  /** Institución de la que vienen las personas. */
  @IsString() @MinLength(2) @MaxLength(200)
  organizacion: string;

  /** Estándar del catálogo o "Aún no lo sé". */
  @IsString() @MinLength(2) @MaxLength(400)
  estandar: string;

  @IsInt() @Min(1) @Max(100000)
  participantes: number;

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
