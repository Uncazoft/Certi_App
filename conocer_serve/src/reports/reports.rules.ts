/** Cálculos del seguimiento administrativo (App CONOCER, lámina "Seguimiento administrativo"). */

export interface SurveyQuestion { key: string; invertida?: boolean }

/**
 * Promedio en la escala de 1 a 4 de la ECE. En una pregunta invertida (¿fue
 * condicionado a tomar un curso?) estar de acuerdo es negativo, así que cuenta al revés.
 */
export function satisfaccionPromedio(responses: Record<string, unknown>[], questions: SurveyQuestion[]): number | null {
  const valores: number[] = [];
  for (const r of responses) {
    for (const q of questions) {
      const v = Number(r?.[q.key]);
      if (v >= 1 && v <= 4) valores.push(q.invertida ? 5 - v : v);
    }
  }
  if (!valores.length) return null;
  return Math.round((valores.reduce((a, b) => a + b, 0) / valores.length) * 100) / 100;
}

const CONCLUIDOS = ['CIERRE', 'AUN_NO_COMPETENTE'];
const PLAN_DEBE_EXISTIR = ['EVALUACION', 'DICTAMEN', 'RESULTADOS', 'TRAMITE', 'EMISION', 'CIERRE', 'AUN_NO_COMPETENTE'];

export const estaConcluido = (status: string) => CONCLUIDOS.includes(status);
export const estaPendiente = (status: string) => !CONCLUIDOS.includes(status) && status !== 'CANCELADO';

/** Documentos que pide la ECE al candidato; el currículum es opcional. */
const DOCUMENTOS_CANDIDATO: { type: string; label: string }[] = [
  { type: 'INE', label: 'INE' },
  { type: 'CURP', label: 'CURP' },
  { type: 'FOTOGRAFIA', label: 'Fotografía' },
];

export interface ExpedienteEstado {
  status: string;
  documentosValidados: string[];
  derechos: boolean;
  diagnostico: boolean;
  carta: boolean;
  planAcordado: boolean;
  evidenciasPendientes: number;
}

/** Lo que ya debería estar en el expediente según la etapa en la que va. */
export function faltantesExpediente(e: ExpedienteEstado): string[] {
  const faltan = DOCUMENTOS_CANDIDATO
    .filter((d) => !e.documentosValidados.includes(d.type))
    .map((d) => `${d.label} sin validar`);
  if (!e.derechos) faltan.push('Derechos y obligaciones sin aceptar');
  if (e.status !== 'PREPARACION' && !e.diagnostico) faltan.push('Diagnóstico sin concluir');
  if (e.status !== 'PREPARACION' && !e.carta) faltan.push('Carta de interés sin firmar');
  if (PLAN_DEBE_EXISTIR.includes(e.status) && !e.planAcordado) faltan.push('Plan de evaluación sin acordar');
  if (e.evidenciasPendientes > 0) faltan.push(`${e.evidenciasPendientes} evidencia(s) sin revisar`);
  return faltan;
}

/** CSV para Excel: escapa comillas y evita que una celda se interprete como fórmula. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const celda = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return '﻿' + rows.map((r) => r.map(celda).join(',')).join('\r\n');
}
