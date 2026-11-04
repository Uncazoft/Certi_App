/** Formato de fechas del Inicio (Angular no tiene registrado el locale es-MX). */

const fechaLarga = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
const fechaCorta = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
const diaSemana = new Intl.DateTimeFormat('es-MX', { weekday: 'short' });
const hora = new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit' });

/** Una fecha sin hora ("2026-11-12") se toma como del día local, no en UTC. */
function aFecha(f: string | null | undefined): Date | null {
  if (!f) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(f) ? `${f}T12:00:00` : f);
  return isNaN(d.getTime()) ? null : d;
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Martes, 12 de noviembre" */
export function fechaLargaEs(f: string | null | undefined): string {
  const d = aFecha(f);
  return d ? capital(fechaLarga.format(d)) : (f ?? '');
}

/** "12 de noviembre de 2026" */
export function fechaCortaEs(f: string | null | undefined): string {
  const d = aFecha(f);
  return d ? fechaCorta.format(d) : (f ?? '');
}

/** Para la agenda: { dia: 'Mié', numero: '12', hora: '10:00' | null } */
export function partesAgenda(f: string | null | undefined): { dia: string; numero: string; hora: string | null } {
  const d = aFecha(f);
  if (!d) return { dia: '', numero: '', hora: null };
  const conHora = !!f && !/^\d{4}-\d{2}-\d{2}$/.test(f) && !/T00:00(:00)?/.test(f);
  return { dia: capital(diaSemana.format(d).replace('.', '')), numero: String(d.getDate()), hora: conHora ? hora.format(d) : null };
}

/** Tiempo transcurrido, solo informativo (no es un plazo): "hace 3 h", "ayer", "hace 6 días". */
export function haceEs(f: string | null | undefined, ahora = new Date()): string {
  const d = aFecha(f);
  if (!d) return '';
  const ms = ahora.getTime() - d.getTime();
  const horas = Math.floor(ms / 3_600_000);
  if (horas < 1) return 'hace un momento';
  if (horas < 24 && d.getDate() === ahora.getDate()) return `hace ${horas} h`;
  const dias = Math.max(1, Math.round(ms / 86_400_000));
  if (dias === 1) return 'ayer';
  if (dias < 60) return `hace ${dias} días`;
  return `hace ${Math.round(dias / 30)} meses`;
}
