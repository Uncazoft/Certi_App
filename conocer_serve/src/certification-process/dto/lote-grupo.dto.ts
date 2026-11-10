import {
  IsArray, ArrayMinSize, ArrayMaxSize, IsUUID, IsOptional, IsBoolean, IsString, MaxLength, IsIn, MinLength,
} from 'class-validator';

/** Mover expedientes a otro grupo (Participantes → "Mover a otro grupo"). */
export class MoverGrupoDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500)
  @IsUUID('4', { each: true })
  process_ids: string[];

  @IsUUID()
  group_id: string;

  /** Rebasar el cupo del grupo destino; exige motivo y queda en la auditoría. */
  @IsOptional() @IsBoolean()
  forzar_cupo?: boolean;

  @IsOptional() @IsString() @MaxLength(300)
  motivo?: string;
}

/** Suspender o reactivar la inscripción de expedientes. */
export class InscripcionDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500)
  @IsUUID('4', { each: true })
  process_ids: string[];

  @IsIn(['activa', 'suspendida'])
  estado: 'activa' | 'suspendida';

  @IsOptional() @IsString() @MinLength(3) @MaxLength(300)
  motivo?: string;
}
