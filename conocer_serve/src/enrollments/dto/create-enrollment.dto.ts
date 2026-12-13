import { IsUUID, IsOptional, IsNumber, IsString, Min, Max } from 'class-validator';

export class CreateEnrollmentDto {
  @IsUUID()
  group_id: string;

  @IsUUID()
  participant_id: string;

  @IsOptional() @IsNumber() @Min(0) @Max(100)
  final_grade?: number;

  @IsOptional() @IsNumber() @Min(0) @Max(100)
  attendance_percentage?: number;


  @IsOptional() @IsString()
  status?: 'enrolled' | 'completed' | 'dropped';
}
