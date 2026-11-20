import {
  IsString, IsOptional, IsUUID, IsInt, IsDateString, Min, MinLength, MaxLength, IsIn, IsBoolean,
} from 'class-validator';
import { Type } from 'class-transformer';
import { MODALIDADES_GRUPO, VISIBILIDADES_GRUPO } from './create-group.dto';

/**
 * Mismos campos que CreateGroupDto, todos opcionales (PATCH /groups/:id).
 * Un EVALUADOR solo puede tocar los campos operativos de su grupo — ver
 * CoursesService.pickEvaluadorEditableGroupFields.
 */
export class UpdateGroupDto {
  @IsOptional() @IsUUID()
  course_id?: string;

  @IsOptional() @IsString() @MinLength(3)
  name?: string;

  @IsOptional() @IsString()
  code?: string;

  @IsOptional() @IsUUID()
  evaluator_id?: string;

  @IsOptional() @IsDateString()
  start_date?: string;

  @IsOptional() @IsDateString()
  end_date?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  capacity?: number;

  @IsOptional() @IsString()
  status?: string;

  @IsOptional() @IsString() @MaxLength(200)
  sede?: string;

  @IsOptional() @IsIn(MODALIDADES_GRUPO)
  modalidad?: string;

  @IsOptional() @IsString() @MaxLength(200)
  horario?: string;

  @IsOptional() @IsIn(VISIBILIDADES_GRUPO)
  visibilidad?: string;

  /** Convocatoria a la que pertenece el grupo; null la quita. */
  @IsOptional() @IsUUID()
  convocatoria_id?: string | null;

  /**
   * updated_at que el usuario vio al abrir el formulario. Si alguien guardó
   * después, se rechaza con 409 CONFLICTO_VERSION en lugar de pisar sus cambios.
   */
  @IsOptional() @IsDateString()
  version?: string;

  /** Inscripción con código (solo la administración). */
  @IsOptional() @IsBoolean()
  inscripcion_abierta?: boolean;

  @IsOptional() @IsDateString()
  inscripcion_desde?: string | null;

  @IsOptional() @IsDateString()
  inscripcion_hasta?: string | null;
}
