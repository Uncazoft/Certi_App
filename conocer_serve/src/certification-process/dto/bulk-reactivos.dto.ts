import { IsUUID, IsBoolean, IsIn, IsOptional, IsString, IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class ReactivoRespuestaDto {
  @IsUUID()
  reactivo_id: string;

  @IsOptional() @IsBoolean()
  respuesta?: boolean | null;

  @IsOptional() @IsString()
  observaciones?: string;

  // Situación emergente: se evaluó por observación o por cuestionario.
  @IsOptional() @IsIn(['observacion', 'cuestionario'])
  modalidad?: 'observacion' | 'cuestionario';
}

export class BulkReactivosDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReactivoRespuestaDto)
  records: ReactivoRespuestaDto[];
}
