import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * QA-0188: de los procesos dados (ya con status AUN_NO_COMPETENTE), los que concluyeron:
 * su juicio "todavía no competente" quedó ratificado. El status cambia al emitir el juicio,
 * pero mientras no se ratifique (o si se repone) el candidato sigue en ese proceso.
 */
export async function tncConcluidos(db: SupabaseClient, processIds: string[]): Promise<Set<string>> {
  if (!processIds.length) return new Set();
  const { data, error } = await db.from('process_dictamenes')
    .select('process_id').in('process_id', processIds).eq('vigente', true).eq('decision', 'ratificado');
  if (error) throw new ConflictException(error.message);
  return new Set((data ?? []).map((d: { process_id: string }) => d.process_id));
}
