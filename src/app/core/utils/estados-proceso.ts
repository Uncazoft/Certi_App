/**
 * Nombre de cada estado de certification_processes.status, igual en todas las
 * pantallas. EMISION: el certificado ya se entregó y falta la encuesta;
 * CIERRE: el expediente se cerró.
 */
export const ESTADO_PROCESO: Record<string, string> = {
  PREPARACION: 'Preparación',
  DIAGNOSTICO: 'Diagnóstico',
  EVALUACION: 'Evaluación',
  DICTAMEN: 'Juicio emitido',
  RESULTADOS: 'Resultados presentados',
  TRAMITE: 'Trámite de certificado',
  EMISION: 'Certificado entregado',
  CIERRE: 'Cerrado',
  AUN_NO_COMPETENTE: 'Aún no competente',
  CANCELADO: 'Cancelado',
};

export function estadoProceso(status: string): string {
  return ESTADO_PROCESO[status] ?? status;
}
