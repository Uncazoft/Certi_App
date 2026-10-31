import { IsIn, IsOptional, IsString } from 'class-validator';

export class ReviewEvaluatorDocumentDto {
  @IsIn(['validated', 'rejected'])
  status: 'validated' | 'rejected';

  // Obligatorio al rechazar: el evaluador corrige a partir de este motivo.
  @IsOptional() @IsString()
  motivo?: string;
}
