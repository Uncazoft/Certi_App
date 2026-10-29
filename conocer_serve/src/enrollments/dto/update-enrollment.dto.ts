import { IsOptional, IsNumber, IsBoolean, IsIn, Min, Max } from 'class-validator';

/**
 * Campos editables de una inscripción (PATCH /enrollments/:id). No se
 * permite mover la inscripción a otro grupo o participante: para eso se
 * borra y se crea una nueva.
 */
export class UpdateEnrollmentDto {
  @IsOptional() @IsNumber() @Min(0) @Max(100)
  final_grade?: number;

  @IsOptional() @IsNumber() @Min(0) @Max(100)
  attendance_percentage?: number;

  @IsOptional() @IsBoolean()
  documents_validated?: boolean;

  @IsOptional() @IsIn(['enrolled', 'completed', 'dropped'])
  status?: 'enrolled' | 'completed' | 'dropped';
}
