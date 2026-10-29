import { IsUUID, IsIn, IsOptional, IsString, IsDateString } from 'class-validator';

/**
 * Campos editables de una certificación (PATCH /certifications/:id). No se
 * permite cambiar `user_id`: una certificación no se reasigna a otra persona.
 */
export class UpdateCertificationDto {
  @IsOptional()
  @IsIn(['EVALUATOR_CREDENTIAL', 'STANDARD'])
  type?: 'EVALUATOR_CREDENTIAL' | 'STANDARD';

  @IsOptional()
  @IsUUID()
  estandar_id?: string;

  @IsOptional()
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsIn(['vigente', 'vencida', 'revocada', 'cancelada'])
  status?: string;

  @IsOptional()
  @IsDateString()
  issued_at?: string;

  @IsOptional()
  @IsDateString()
  expires_at?: string;

  @IsOptional()
  @IsString()
  certificate_url?: string;
}
