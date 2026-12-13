import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateQuoteRequestDto {
  @Transform(recortar) @IsString() @MinLength(2) @MaxLength(150)
  nombre: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail() @MaxLength(200)
  correo: string;

  @Transform(recortar) @IsOptional() @IsString() @MaxLength(30)
  telefono?: string;

  /** Institución de la que vienen las personas. */
  @Transform(recortar) @IsString() @MinLength(2) @MaxLength(200)
  organizacion: string;

  /** Estándar del catálogo o "Aún no lo sé". */
  @Transform(recortar) @IsString() @MinLength(2) @MaxLength(400)
  estandar: string;

  @IsInt() @Min(1) @Max(100000)
  participantes: number;

  @Transform(recortar) @IsOptional() @IsString() @MaxLength(2000)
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
