import { IsString, MaxLength, MinLength } from 'class-validator';

/** Cierre global de sesiones: acción de emergencia, con contraseña y motivo. */
export class RevocarTodasDto {
  @IsString({ message: 'Escribe tu contraseña para confirmar.' })
  @MinLength(1, { message: 'Escribe tu contraseña para confirmar.' })
  password: string;

  @IsString({ message: 'Escribe tu contraseña para confirmar.' })
  @MinLength(10, { message: 'Explica el motivo (al menos 10 caracteres).' })
  @MaxLength(500, { message: 'El motivo puede tener hasta 500 caracteres.' })
  motivo: string;
}
