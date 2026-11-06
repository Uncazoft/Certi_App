import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class DeleteUserDto {
  @IsString()
  @MinLength(1, { message: 'Debes ingresar tu contraseña para confirmar.' })
  password: string;

  @IsOptional()
  @IsString({ message: 'Escribe el motivo.' })
  @MaxLength(500, { message: 'El motivo puede tener hasta 500 caracteres.' })
  motivo?: string;
}
