import { IsIn, IsOptional, IsString, IsNumber } from 'class-validator';

export class EmitJudgmentDto {
  @IsIn(['competente', 'aun_no_competente'])
  result: 'competente' | 'aun_no_competente';

  @IsOptional()
  @IsNumber()
  final_score?: number;

  @IsOptional()
  @IsString()
  observations?: string;

  // ── Campos de la cédula de evaluación (los llena el evaluador) ──
  @IsOptional() @IsString()
  mejores_practicas?: string;

  @IsOptional() @IsString()
  recomendaciones?: string;

  @IsOptional() @IsString()
  incidencias?: string;

  /** Firma del evaluador en la cédula (data URL). */
  @IsOptional() @IsString()
  evaluator_signature?: string;
}
