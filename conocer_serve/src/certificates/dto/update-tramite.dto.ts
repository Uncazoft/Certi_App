import { IsBoolean, IsDateString, IsIn, IsOptional, IsString } from 'class-validator';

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
