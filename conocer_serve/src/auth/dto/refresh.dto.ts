import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class RefreshDto {
  /** Solo para migrar sesiones viejas; lo normal es la cookie httpOnly. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  refreshToken?: string;
}
