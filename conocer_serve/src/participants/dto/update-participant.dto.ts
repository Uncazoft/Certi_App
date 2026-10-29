import { IsString, IsEmail, IsOptional, IsUUID, MinLength } from 'class-validator';

/** Mismos campos que CreateParticipantDto, todos opcionales (PATCH /participants/:id). */
export class UpdateParticipantDto {
  @IsOptional() @IsUUID()
  user_id?: string;

  @IsOptional() @IsString() @MinLength(3)
  full_name?: string;

  @IsOptional() @IsEmail()
  email?: string;

  @IsOptional() @IsString()
  phone?: string;

  @IsOptional() @IsString()
  national_id?: string;
}
