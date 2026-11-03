import { ADMIN_ROLES } from '../common/roles';
/** Documentos que pide la ECE a un evaluador (App CONOCER, lámina "Evaluadores"). */
export const EVALUATOR_DOCUMENT_TYPES = [
  'INE', 'CURP', 'FOTOGRAFIA', 'CURRICULUM', 'CONSTANCIA_ESTUDIOS',
  'CERTIFICADO', 'SITUACION_FISCAL', 'DATOS_BANCARIOS',
] as const;
export type EvaluatorDocumentType = (typeof EVALUATOR_DOCUMENT_TYPES)[number];

/** Estos admiten varios archivos; en los demás, subir uno nuevo reemplaza al anterior. */
export const MULTI_FILE_TYPES: readonly string[] = ['CONSTANCIA_ESTUDIOS', 'CERTIFICADO'];

/** Tipos sin al menos un documento validado. No bloquea asignar al evaluador: solo se avisa. */
export function tiposPendientes(docs: { type: string; status: string }[]): EvaluatorDocumentType[] {
  return EVALUATOR_DOCUMENT_TYPES.filter((t) => !docs.some((d) => d.type === t && d.status === 'validated'));
}

/** Quién puede abrir un documento: su dueño o un administrador. Otros evaluadores, no. */
export function puedeVerDocumento(user: { id: string; role: string }, ownerId: string): boolean {
  return user.id === ownerId || ADMIN_ROLES.includes(user.role);
}
