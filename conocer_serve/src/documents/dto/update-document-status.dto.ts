import { IsIn, IsOptional, IsString } from 'class-validator';

export class UpdateDocumentStatusDto {
  @IsIn(['validated', 'rejected'])
  status: 'validated' | 'rejected';

  // Obligatorias al rechazar: el candidato corrige a partir de ellas.
  @IsOptional() @IsString()
  observaciones?: string;
}
