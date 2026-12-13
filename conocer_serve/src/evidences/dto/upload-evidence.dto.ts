import { IsString, MinLength, IsOptional, IsUUID, MaxLength } from 'class-validator';

export class UploadEvidenceDto {
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  evidence_type: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  /** Producto (lista de cotejo) que se está entregando. */
  @IsOptional()
  @IsUUID()
  guia_id?: string;
}
