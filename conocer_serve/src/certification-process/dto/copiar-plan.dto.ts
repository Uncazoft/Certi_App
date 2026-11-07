import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsOptional, IsUUID } from 'class-validator';

/** Usar el plan de un expediente para otros del mismo estándar (modo grupo). */
export class CopiarPlanDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  destinos: string[];

  /** true: se envía a cada candidato para que lo acepte; false: queda como borrador. */
  @IsOptional()
  @IsBoolean()
  submit?: boolean;
}
