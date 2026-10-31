import { IsIn, IsUUID } from 'class-validator';

/** El formato se firmó en papel: el evaluador registra el escaneo como respaldo. */
export class PaperSignatureDto {
  @IsIn(['derechos', 'carta', 'plan'])
  documento: 'derechos' | 'carta' | 'plan';

  @IsUUID()
  evidence_id: string;
}
