import { IsArray, IsEmail, IsString, MinLength, IsNotEmpty, MaxLength } from 'class-validator';

export class RegisterEvaluadorDto {
  @IsString()
  @IsNotEmpty({ message: 'El nombre es requerido.' })
  @MaxLength(150)
  nombre: string;

  @IsEmail({}, { message: 'El correo no tiene un formato válido.' })
  correo: string;

  @IsString()
  @MinLength(6, { message: 'La contraseña debe tener al menos 6 caracteres.' })
  @MaxLength(128)
  password: string;

  @IsString()
  @IsNotEmpty({ message: 'El teléfono es requerido.' })
  @MaxLength(20)
  telefono: string;

  @IsArray({ message: 'Los estándares deben ser un arreglo.' })
  @IsString({ each: true })
  estandares: string[];
}
