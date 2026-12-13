import { IsString, Matches, MaxLength } from 'class-validator';

/** Código de grupo: 8 caracteres sin los ambiguos (0/O, 1/I/L). Se acepta en minúsculas. */
export const PATRON_CODIGO = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/i;

export class UnirseGrupoDto {
  @IsString() @Matches(PATRON_CODIGO, { message: 'El código tiene 8 letras y números.' })
  @MaxLength(20)
  codigo: string;
}
