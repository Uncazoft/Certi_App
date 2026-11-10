import {
  IsUUID, IsDateString, IsOptional, IsString, IsIn, IsBoolean, Matches, MaxLength,
  IsArray, ArrayMinSize, ArrayMaxSize, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export const TIPOS_SESION = ['alineacion', 'diagnostico', 'evaluacion', 'resultados', 'otra'];
export const ESTADOS_ASISTENCIA = ['presente', 'tarde', 'justificado', 'ausente'];
const HORA = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export class CreateSessionDto {
  @IsUUID()
  group_id: string;

  @IsDateString()
  session_date: string;

  @IsOptional() @Matches(HORA, { message: 'La hora de inicio debe ser HH:MM.' })
  start_time?: string;

  @IsOptional() @Matches(HORA, { message: 'La hora de fin debe ser HH:MM.' })
  end_time?: string;

  @IsOptional() @IsString() @MaxLength(200)
  topic?: string;

  @IsOptional() @IsIn(TIPOS_SESION)
  tipo?: string;

  @IsOptional() @IsString() @MaxLength(200)
  lugar?: string;
}

export class UpdateSessionDto {
  @IsOptional() @IsDateString()
  session_date?: string;

  @IsOptional() @Matches(HORA, { message: 'La hora de inicio debe ser HH:MM.' })
  start_time?: string | null;

  @IsOptional() @Matches(HORA, { message: 'La hora de fin debe ser HH:MM.' })
  end_time?: string | null;

  @IsOptional() @IsString() @MaxLength(200)
  topic?: string | null;

  @IsOptional() @IsIn(TIPOS_SESION)
  tipo?: string | null;

  @IsOptional() @IsString() @MaxLength(200)
  lugar?: string | null;

  @IsOptional() @IsBoolean()
  cancelada?: boolean;
}

export class RegistroAsistenciaDto {
  /** Expediente (certificación) o inscripción (capacitación), según el tipo de curso del grupo. */
  @IsUUID()
  integrante_id: string;

  @IsIn(ESTADOS_ASISTENCIA)
  estado: string;

  @IsOptional() @Matches(HORA)
  hora?: string;

  @IsOptional() @IsString() @MaxLength(300)
  nota?: string;

  /** Cuándo se capturó en el dispositivo (sin conexión); gana el más reciente. */
  @IsOptional() @IsDateString()
  capturado_at?: string;
}

export class AsistenciaSesionDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => RegistroAsistenciaDto)
  registros: RegistroAsistenciaDto[];
}
