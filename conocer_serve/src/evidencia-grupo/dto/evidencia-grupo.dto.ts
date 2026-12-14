import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export const TIPOS_EVIDENCIA_GRUPO = ['foto_evaluacion', 'lista_asistencia', 'otra'] as const;
export type TipoEvidenciaGrupo = (typeof TIPOS_EVIDENCIA_GRUPO)[number];

export class SubirEvidenciaGrupoDto {
  @IsOptional() @IsIn(TIPOS_EVIDENCIA_GRUPO)
  tipo?: TipoEvidenciaGrupo;

  @IsOptional() @IsString() @MaxLength(500)
  descripcion?: string;
}

export class EliminarEvidenciaGrupoDto {
  /** Obligatorio para la administración; queda en la auditoría. */
  @IsOptional() @IsString() @MinLength(5, { message: 'Escribe el motivo (al menos 5 caracteres).' }) @MaxLength(500)
  motivo?: string;
}
