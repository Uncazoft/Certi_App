import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { LISTA_MARCAS } from '../configuracion.service';
import type { Marca } from '../configuracion.service';

class MantenimientoDto {
  @IsBoolean({ message: 'Indica si el mantenimiento está activo.' })
  activo: boolean;

  @IsString({ message: 'Escribe el mensaje de mantenimiento.' })
  @MaxLength(300, { message: 'El mensaje puede tener hasta 300 caracteres.' })
  mensaje: string;

  @IsOptional()
  @IsISO8601({}, { message: 'La hora estimada de regreso no es una fecha válida.' })
  hasta?: string | null;
}

class ModulosDto {
  @IsBoolean({ message: 'Indica si el registro público está encendido.' }) registroPublico: boolean;
  @IsBoolean({ message: 'Indica si las cotizaciones están encendidas.' }) cotizaciones: boolean;
  @IsBoolean({ message: 'Indica si la verificación pública está encendida.' }) verificacionPublica: boolean;
  @IsOptional() @IsBoolean({ message: 'Indica si la evaluación sin conexión está encendida.' }) evaluacionSinConexion?: boolean;
  @IsOptional() @IsBoolean({ message: 'Indica si la firma guardada está encendida.' }) firmaGuardada?: boolean;
  @IsOptional() @IsBoolean({ message: 'Indica si los recordatorios automáticos están encendidos.' }) recordatoriosCandidato?: boolean;
}

class AppDto {
  @IsIn(LISTA_MARCAS, { message: 'Elige un nombre de app válido.' })
  marca: Marca;
}

/** Cambio de la configuración global: siempre con motivo (queda en la auditoría). */
export class ActualizarConfiguracionDto {
  @ValidateNested() @Type(() => MantenimientoDto)
  mantenimiento: MantenimientoDto;

  @ValidateNested() @Type(() => ModulosDto)
  modulos: ModulosDto;

  /** Opcional: clientes anteriores no la mandan. */
  @IsOptional() @ValidateNested() @Type(() => AppDto)
  app?: AppDto;

  @IsString({ message: 'Escribe el motivo del cambio.' })
  @MinLength(5, { message: 'Escribe el motivo del cambio (al menos 5 caracteres).' })
  @MaxLength(500, { message: 'El motivo puede tener hasta 500 caracteres.' })
  motivo: string;
}
