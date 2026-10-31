import { IsDateString, IsObject, IsString } from 'class-validator';

/** El candidato corrige la encuesta 2 después de que un administrador lo autoriza. */
export class CorrectSurveyDto {
  @IsObject()
  responses: Record<string, unknown>;

  @IsDateString()
  fecha_respuesta: string;

  // Las respuestas cambian, así que se vuelve a firmar.
  @IsString()
  firma: string;
}
