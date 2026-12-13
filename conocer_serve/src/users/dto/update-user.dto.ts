import { IsBoolean, IsIn, IsOptional, IsString, MinLength, MaxLength } from 'class-validator';

/**
 * Campos que PATCH /users/:id puede modificar. Con el ValidationPipe global
 * (whitelist + forbidNonWhitelisted) cualquier otra columna de `users`
 * (password_hash, email, avatar_status, refresh_token_hash…) se rechaza con 400.
 * Los permisos por campo (is_active solo admin, role solo SUPER_ADMIN) se
 * aplican en UsersService.update.
 */
export class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  @MaxLength(150)
  full_name?: string;

  @IsOptional() @IsString()
  @MaxLength(20)
  phone?: string | null;

  @IsOptional() @IsString()
  @MaxLength(200)
  institution_name?: string | null;

  @IsOptional() @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsIn(['SUPER_ADMIN', 'ADMIN', 'EVALUADOR', 'CANDIDATO'], { message: 'Rol inválido.' })
  role?: 'SUPER_ADMIN' | 'ADMIN' | 'EVALUADOR' | 'CANDIDATO';
}
