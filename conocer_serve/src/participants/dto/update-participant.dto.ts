import { IsString, IsEmail, IsOptional, IsUUID, MinLength, MaxLength } from 'class-validator';

/** Mismos campos que CreateParticipantDto, todos opcionales (PATCH /participants/:id). */
export class UpdateParticipantDto {
  @IsOptional() @IsUUID()
  user_id?: string;

  @IsOptional() @IsString() @MinLength(3)
  @MaxLength(150)
  full_name?: string;

  @IsOptional() @IsEmail()
  email?: string;

  @IsOptional() @IsString()
  @MaxLength(20)
  phone?: string;

  @IsOptional() @IsString()
  @MaxLength(20)
  national_id?: string;
}
