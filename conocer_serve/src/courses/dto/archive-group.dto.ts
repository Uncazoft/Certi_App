import { IsBoolean } from 'class-validator';

export class ArchiveGroupDto {
  @IsBoolean()
  archivar: boolean;
}
