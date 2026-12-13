import {
  IsEmail,
  IsString,
  MinLength,
  MaxLength,
  IsOptional,
  IsIn,
} from 'class-validator';
import { Transform } from 'class-transformer';

export type UserRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'EVALUADOR'
  | 'CANDIDATO';

export class RegisterDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'El nombre completo es requerido.' })
  @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  @MaxLength(150, { message: 'El nombre no puede pasar de 150 caracteres.' })
  full_name: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: 'El email no tiene un formato válido.' })
  @MaxLength(254, { message: 'El email es demasiado largo.' })
  email: string;

  @IsString()
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres.' })
  @MaxLength(128, { message: 'La contraseña no puede pasar de 128 caracteres.' })
  password: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(20, { message: 'El teléfono es demasiado largo.' })
  phone?: string;

  // El registro público siempre crea candidatos — los demás roles solo los
  // asigna un administrador (PATCH /users/:id/role). Se sigue aceptando el
  // campo por compatibilidad con el frontend, pero solo con 'CANDIDATO'.
  @IsOptional()
  @IsIn(['CANDIDATO'], {
    message: 'El registro público solo permite crear cuentas de candidato.',
  })
  role?: UserRole;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'El nombre de la institución es demasiado largo.' })
  institution_name?: string;
}
