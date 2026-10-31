import { IsIn, IsOptional, IsString } from 'class-validator';

export class UpdateFichaStatusDto {
  @IsIn(['validada', 'rechazada'])
  status: 'validada' | 'rechazada';

  // Obligatorio al rechazar: el candidato lo ve para corregir su ficha.
  @IsOptional()
  @IsString()
  motivo?: string;
}
