import {
  IsString, IsOptional, IsUUID, IsInt, IsDateString, Min, MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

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
}
