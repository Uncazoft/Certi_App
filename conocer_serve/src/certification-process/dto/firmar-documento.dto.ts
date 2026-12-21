import { IsIn, IsString, MaxLength } from 'class-validator';
import type { DocumentoFirmado } from '../process-rules';

/** El candidato firma un documento que quedó sin su firma (expedientes anteriores al cambio). */
export class FirmarDocumentoDto {
  @IsIn(['carta_diagnostico', 'plan', 'instrumento', 'cedula'])
  documento: DocumentoFirmado;

  @IsString()
  @MaxLength(400000)
  firma: string;
}
