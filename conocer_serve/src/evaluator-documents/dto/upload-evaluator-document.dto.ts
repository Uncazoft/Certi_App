import { IsIn } from 'class-validator';
import { EVALUATOR_DOCUMENT_TYPES } from '../evaluator-documents.rules';
import type { EvaluatorDocumentType } from '../evaluator-documents.rules';

export class UploadEvaluatorDocumentDto {
  @IsIn(EVALUATOR_DOCUMENT_TYPES)
  type: EvaluatorDocumentType;
}
