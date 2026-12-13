import { IsEmail, IsString, MinLength, IsNotEmpty, MaxLength } from 'class-validator';

export class RegisterCandidatoDto {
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
  @IsNotEmpty({ message: 'La CURP es requerida.' })
  @MaxLength(18)
  curp: string;

  @IsString()
  @IsNotEmpty({ message: 'El teléfono es requerido.' })
  @MaxLength(20)
  telefono: string;

  @IsString()
  @IsNotEmpty({ message: 'El domicilio es requerido.' })
  @MaxLength(300)
  domicilio: string;

  @IsString()
  @IsNotEmpty({ message: 'El grado de estudios es requerido.' })
  @MaxLength(100)
  gradoEstudios: string;

  @IsString()
  @IsNotEmpty({ message: 'El sector productivo es requerido.' })
  @MaxLength(150)
  sectorProductivo: string;
}
