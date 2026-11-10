import { IsBoolean } from 'class-validator';

/** En modo grupo se aplica a todo el grupo del expediente; sin grupo, a ese expediente. */
export class StageCandidateAccessDto {
  @IsBoolean()
  enabled: boolean;
}
