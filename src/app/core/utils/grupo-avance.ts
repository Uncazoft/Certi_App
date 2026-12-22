import { AvanceCandidato } from '../services/certification-process.service';

export type TonoAvance = 'ok' | 'accion' | 'espera' | 'neutro';
export interface DetalleAvance { texto: string; tono: TonoAvance; boton: string }

export function etapaCompletaDe(c: AvanceCandidato, code: string): boolean {
  return ['completed', 'skipped'].includes(c.etapas[code] ?? '');
}

export function estadoEtapaDe(c: AvanceCandidato, code: string): string {
  const s = c.etapas[code];
  return s === 'completed' ? 'Completada' : s === 'skipped' ? 'Omitida' : s === 'in_progress' ? 'En curso' : 'Pendiente';
}

/**
 * Qué hizo (o le falta) a un candidato en una etapa, para la vista del
 * grupo, y qué botón le toca al evaluador. `tono: 'accion'` = el evaluador
 * tiene algo que hacer con ese candidato.
 */
export function detalleAvance(c: AvanceCandidato, code: string, productosRequeridos: number): DetalleAvance {
  const hecho = etapaCompletaDe(c, code);
  switch (code) {
    case 'DERECHOS_OBLIGACIONES':
      return c.derechos_aceptados
        ? { texto: 'Aceptó sus derechos y obligaciones', tono: 'ok', boton: 'Ver' }
        : { texto: 'Aún no los acepta', tono: 'espera', boton: 'Ver' };
    case 'DIAGNOSTICO':
      if (c.diagnostico.estado === 'calificado') return { texto: `Calificado · ${c.diagnostico.resultado}`, tono: 'ok', boton: 'Ver' };
      if (c.diagnostico.estado === 'enviado') return { texto: 'Entregó su diagnóstico · por calificar', tono: 'accion', boton: 'Calificar' };
      return { texto: 'No ha hecho el diagnóstico', tono: 'espera', boton: 'Ver' };
    case 'CARTA_COMPROMISO':
      return c.carta_firmada
        ? { texto: 'Carta firmada', tono: 'ok', boton: 'Ver' }
        : { texto: 'Falta firmar la carta', tono: 'espera', boton: 'Ver' };
    case 'PREPARACION_EVALUACION':
      if (c.plan === 'aprobado') return { texto: 'Aceptó el plan de evaluación', tono: 'ok', boton: 'Ver' };
      if (c.plan === 'propuesto') return { texto: 'Plan recibido · falta que lo acepte', tono: 'espera', boton: 'Ver' };
      if (c.plan_cambios) return { texto: `Pidió cambios al plan${c.plan_cambios.comentarios ? `: «${c.plan_cambios.comentarios}»` : ''}`, tono: 'accion', boton: 'Ver' };
      return { texto: 'Aún no recibe el plan', tono: 'neutro', boton: 'Ver' };
    case 'RECOPILACION_EVIDENCIAS': {
      const e = c.evidencias;
      const partes: string[] = [];
      partes.push(productosRequeridos ? `${e.productos_entregados}/${productosRequeridos} productos` : `${e.total} ${e.total === 1 ? 'evidencia' : 'evidencias'}`);
      if (e.pendientes) partes.push(`${e.pendientes} por revisar`);
      if (e.rechazadas) partes.push(`${e.rechazadas} rechazada${e.rechazadas === 1 ? '' : 's'}`);
      if (hecho) return { texto: partes.join(' · '), tono: 'ok', boton: 'Ver' };
      if (!e.total) return { texto: 'No ha subido evidencias', tono: 'espera', boton: 'Ver' };
      if (e.pendientes > 0) return { texto: partes.join(' · '), tono: 'accion', boton: 'Revisar evidencias' };
      return { texto: partes.join(' · '), tono: 'accion', boton: 'Cerrar recopilación' };
    }
    case 'EMISION_JUICIO':
      if (c.juicio) return { texto: c.juicio === 'competente' ? 'Juicio: Competente' : 'Juicio: Todavía no competente', tono: 'ok', boton: 'Ver' };
      if (!c.instrumento.total || c.instrumento.evaluados < c.instrumento.total) {
        return { texto: `Instrumento ${c.instrumento.evaluados}/${c.instrumento.total} reactivos`, tono: 'accion', boton: 'Calificar instrumento' };
      }
      return { texto: 'Instrumento completo · listo para emitir el juicio', tono: 'accion', boton: 'Emitir juicio' };
    case 'PRESENTACION_RESULTADOS':
      if (c.resultados.conforme !== null) return { texto: c.resultados.conforme ? 'Conforme con sus resultados' : 'No está conforme con sus resultados', tono: 'ok', boton: 'Ver' };
      if (c.resultados.presentados) return { texto: 'Resultados presentados · esperando su respuesta', tono: 'espera', boton: 'Ver' };
      return c.juicio
        ? { texto: 'Falta presentarle sus resultados', tono: 'accion', boton: 'Presentar' }
        : { texto: 'Aún sin juicio', tono: 'neutro', boton: 'Ver' };
    case 'TRAMITE_CERTIFICADO':
      return c.tramite
        ? { texto: `Trámite: ${c.tramite.replace('_', ' ')}`, tono: hecho ? 'ok' : 'espera', boton: 'Ver' }
        : { texto: c.juicio === 'competente' ? 'Sin trámite iniciado' : 'No aplica todavía', tono: 'neutro', boton: 'Ver' };
    default:
      return hecho
        ? { texto: 'Completada', tono: 'ok', boton: 'Ver' }
        : { texto: c.etapas[code] === 'in_progress' ? 'En curso' : 'Pendiente', tono: 'espera', boton: 'Ver' };
  }
}
