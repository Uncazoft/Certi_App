import { IsString, MinLength, IsOptional, IsUUID } from 'class-validator';

export class UploadEvidenceDto {
  @IsString()
  @MinLength(2)
  evidence_type: string;

  @IsOptional()
  @IsString()
  description?: string;

  /** Producto (lista de cotejo) que se está entregando. */
  @IsOptional()
  @IsUUID()
  guia_id?: string;
}
