import { IsUUID, IsIn, IsString, IsOptional, IsArray, IsNumber, Min, MinLength } from 'class-validator';
import type { DiagnosticQuestionType } from './create-diagnostic-question.dto';

/** Mismos campos que CreateDiagnosticQuestionDto, todos opcionales (PATCH /diagnostic-questions/:id). */
export class UpdateDiagnosticQuestionDto {
  // El frontend reenvía el estándar al editar; se acepta igual que al crear.
  @IsOptional() @IsUUID()
  estandar_id?: string;

  @IsOptional() @IsIn(['opcion_multiple', 'abierta', 'unir_reactivos'])
  type?: DiagnosticQuestionType;

  @IsOptional() @IsString() @MinLength(3)
  prompt?: string;

  @IsOptional() @IsArray()
  options?: Record<string, string>[];

  @IsOptional() @IsString()
  correct_option_id?: string;

  @IsOptional() @IsNumber()
  order_index?: number;

  @IsOptional() @IsNumber() @Min(0.01)
  points?: number;
}
