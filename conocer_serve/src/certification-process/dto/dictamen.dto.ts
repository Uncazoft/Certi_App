import { IsIn, IsOptional, IsString, IsUUID } from 'class-validator';

export class DictamenDecisionDto {
  @IsIn(['ratificado', 'no_ratificado'])
  decision: 'ratificado' | 'no_ratificado';

  @IsOptional()
  @IsString()
  notas?: string;
}

export class ReposicionDto {
  @IsUUID()
  evaluator_id: string;
}
