import {
  IsEmail,
  IsString,
  MinLength,
  IsOptional,
  IsIn,
} from 'class-validator';

export type UserRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'EVALUADOR'
  | 'CANDIDATO'
  | 'GRUPO_DICTAMEN';

export class RegisterDto {
  @IsString({ message: 'El nombre completo es requerido.' })
  @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  full_name: string;

  @IsEmail({}, { message: 'El email no tiene un formato válido.' })
  email: string;

  @IsString()
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres.' })
  password: string;

  @IsOptional()
  @IsString()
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
  institution_name?: string;
}
