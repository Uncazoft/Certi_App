import { IsString, IsOptional, IsInt, Min, MinLength, IsIn } from 'class-validator';

export const INSTRUMENTO_TIPOS = ['guia_observacion', 'lista_cotejo', 'cuestionario'] as const;
export type InstrumentoTipo = (typeof INSTRUMENTO_TIPOS)[number];

/** Un instrumento del IEC: Guía de observación, Lista de cotejo o Cuestionario. */
export class CreateGuiaDto {
  @IsString() @MinLength(1)
  titulo: string;

  @IsOptional() @IsString()
  instrucciones?: string;

  @IsOptional() @IsInt() @Min(1)
  orden?: number;

  @IsOptional() @IsIn(INSTRUMENTO_TIPOS)
  tipo?: InstrumentoTipo;

  /** Lista de cotejo: producto que el candidato debe entregar (ej. "Registro de atención al usuario"). */
  @IsOptional() @IsString()
  producto?: string | null;

  /** Elemento del EC al que pertenece (1, 2, ...). */
  @IsOptional() @IsInt() @Min(1)
  elemento?: number | null;
}
