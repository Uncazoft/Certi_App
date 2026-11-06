import { IsString, MaxLength, MinLength } from 'class-validator';

/** Cerrar las sesiones de un usuario exige decir por qué (queda en la auditoría). */
export class RevokeSessionsDto {
  @IsString({ message: 'Escribe el motivo.' })
  @MinLength(5, { message: 'Escribe el motivo (al menos 5 caracteres).' })
  @MaxLength(500, { message: 'El motivo puede tener hasta 500 caracteres.' })
  motivo: string;
}
