import { IsString, MaxLength, MinLength } from 'class-validator';

export class AprobarDto {
  @IsString({ message: 'Escribe tu contraseña para confirmar.' })
  @MinLength(1, { message: 'Escribe tu contraseña para confirmar.' })
  password: string;
}

export class RechazarDto {
  @IsString({ message: 'Explica por qué la rechazas.' })
  @MinLength(5, { message: 'Explica por qué la rechazas (al menos 5 caracteres).' })
  @MaxLength(500, { message: 'El motivo puede tener hasta 500 caracteres.' })
  motivo: string;
}
