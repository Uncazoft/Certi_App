import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Documentos obligatorios de quien se certifica (App CONOCER, lámina 1).
 * Debe coincidir con los `requirement: 'required'` de DOCUMENT_TYPES en el front.
 */
export const DOCUMENTOS_REQUERIDOS = ['INE', 'CURP', 'FOTOGRAFIA'] as const;

export const NOMBRE_DOCUMENTO: Record<string, string> = {
  INE: 'Identificación oficial (INE)',
  CURP: 'CURP',
  FOTOGRAFIA: 'Fotografía',
};

/**
 * Dos niveles, en orden:
 *  · 'subidos': para enviar la Ficha de Registro basta con haberlos subido
 *    (pendientes de revisión o validados; uno rechazado hay que volver a subirlo).
 *  · 'validados': para entrar a un grupo, la administración ya los validó.
 */
export type NivelDocumentos = 'subidos' | 'validados';

type Doc = { type: string; status: string };

/** Tipos obligatorios que todavía no cumplen el nivel pedido. Función pura. */
export function documentosFaltantes(docs: Doc[], nivel: NivelDocumentos): string[] {
  const cuenta = (d: Doc) => (nivel === 'validados' ? d.status === 'validated' : d.status === 'validated' || d.status === 'pending');
  return DOCUMENTOS_REQUERIDOS.filter((t) => !docs.some((d) => d.type === t && cuenta(d)));
}

/** Mensaje para el usuario con lo que falta. */
export function mensajeFaltantes(faltan: string[], nivel: NivelDocumentos, quien = 'Te falta'): string {
  const lista = faltan.map((t) => NOMBRE_DOCUMENTO[t] ?? t).join(', ');
  return nivel === 'subidos'
    ? `${quien} subir tus documentos obligatorios: ${lista}. Súbelos en Mi perfil → Mis documentos.`
    : `${quien} que la administración valide estos documentos obligatorios: ${lista}.`;
}

/**
 * Documentos del usuario: los que subió como candidato (`documents`, por su
 * registro de participante) y, si también es evaluador, los de su expediente
 * de evaluador (`evaluator_documents`), que son los mismos INE, CURP y foto.
 */
export async function documentosDeUsuario(db: SupabaseClient, userId: string): Promise<Doc[]> {
  const { data: participantes } = await db.from('participants').select('id').eq('user_id', userId);
  const ids = (participantes ?? []).map((p: { id: string }) => p.id);
  const [{ data: comoCandidato }, { data: comoEvaluador }] = await Promise.all([
    ids.length
      ? db.from('documents').select('type, status').in('participant_id', ids)
      : Promise.resolve({ data: [] as Doc[] }),
    db.from('evaluator_documents').select('type, status').eq('user_id', userId),
  ]);
  return [...((comoCandidato ?? []) as Doc[]), ...((comoEvaluador ?? []) as Doc[])];
}

/** Lanza 409 con lo que falta si el usuario no cumple el nivel pedido. */
export async function exigirDocumentos(db: SupabaseClient, userId: string, nivel: NivelDocumentos, quien?: string): Promise<void> {
  const faltan = documentosFaltantes(await documentosDeUsuario(db, userId), nivel);
  if (faltan.length) throw new ConflictException(mensajeFaltantes(faltan, nivel, quien));
}
