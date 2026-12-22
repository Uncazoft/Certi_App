import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** Folio del certificado CONOCER: 6–40 letras, números, guiones o diagonales y al menos 4 dígitos. */
export const FOLIO_CONOCER = /^(?=(?:\D*\d){4})[A-Z0-9][A-Z0-9/-]{5,39}$/;

/** El administrador corrige un folio CONOCER mal capturado. */
export class CorregirFolioDto {
  @IsString()
  folio_oficial: string;

  @IsString()
  @MinLength(5, { message: 'Explica el motivo de la corrección (al menos 5 caracteres).' })
  @MaxLength(500, { message: 'El motivo no puede pasar de 500 caracteres.' })
  motivo: string;
}

/** El administrador registra el avance del certificado oficial. */
export class UpdateTramiteDto {
  @IsIn(['solicitado_conocer', 'expedido', 'entregado'])
  estado: 'solicitado_conocer' | 'expedido' | 'entregado';

  @IsOptional() @IsString()
  folio_oficial?: string;

  @IsOptional() @IsDateString()
  fecha_expedicion?: string;

  @IsOptional() @IsDateString()
  fecha_entrega?: string;
}

/** El candidato elige cómo recibir su certificado. */
export class PreferenciasEntregaDto {
  @IsIn(['fisica', 'digital', 'fisica_digital'])
  modalidad_entrega: 'fisica' | 'digital' | 'fisica_digital';

  @IsBoolean()
  con_foto: boolean;
}
