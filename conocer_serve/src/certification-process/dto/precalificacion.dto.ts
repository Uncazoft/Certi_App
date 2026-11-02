import { IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CorregirReactivoDto {
  @IsUUID()
  reactivo_id: string;

  @IsOptional() @IsBoolean()
  respuesta?: boolean;

  @IsOptional() @IsString()
  observaciones?: string;

  @IsOptional() @IsIn(['observacion', 'cuestionario'])
  modalidad?: 'observacion' | 'cuestionario';

  @IsString() @MinLength(5) @MaxLength(1000)
  motivo: string;
}

export class FirmaCandidatoDto {
  @IsString()
  signature: string;
}

export class RespuestasBateriaDto {
  /** Número de pregunta → opción elegida. */
  @IsObject()
  respuestas: Record<string, string>;
}
