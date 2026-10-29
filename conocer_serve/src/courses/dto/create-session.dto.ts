import { IsUUID, IsDateString, IsOptional, IsString } from 'class-validator';

export class CreateSessionDto {
  @IsUUID()
  group_id: string;

  @IsDateString()
  session_date: string;

  @IsOptional() @IsString()
  start_time?: string;

  @IsOptional() @IsString()
  end_time?: string;

  @IsOptional() @IsString()
  topic?: string;
}
