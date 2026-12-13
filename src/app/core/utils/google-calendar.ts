/** Zona de los centros de evaluación (igual que ZONA_HORARIA del backend). */
const ZONA = 'America/Mexico_City';

export interface EventoParaGoogle {
  titulo: string;
  /** AAAA-MM-DD */
  fecha: string;
  /** Texto libre del plan: "10:00", "10:00 a 13:00", "9:30-12". Sin hora = todo el día. */
  horario?: string | null;
  lugar?: string | null;
  detalle?: string | null;
}

function horas(horario: string): string[] {
  return [...horario.matchAll(/(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|am|pm)?/gi)]
    .map((m) => {
      let h = Number(m[1]);
      const sufijo = (m[3] ?? '').replace(/[\s.]/g, '').toLowerCase();
      if (sufijo === 'pm' && h < 12) h += 12;
      if (sufijo === 'am' && h === 12) h = 0;
      return h <= 23 ? `${String(h).padStart(2, '0')}${m[2] ?? '00'}00` : '';
    })
    .filter(Boolean)
    .slice(0, 2);
}

function diaSiguiente(fecha: string): string {
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(Date.UTC(a, m - 1, d + 1));
  return f.toISOString().slice(0, 10).replace(/-/g, '');
}

/**
 * Enlace que abre Google Calendar con el evento ya llenado: el usuario solo
 * toca "Guardar". Sin archivos ni descargas. Con una hora, dura una hora; sin
 * hora, es de todo el día.
 */
export function enlaceGoogleCalendar(e: EventoParaGoogle): string {
  const dia = e.fecha.replace(/-/g, '');
  const [inicio, fin] = horas(e.horario ?? '');
  let fechas: string;
  if (inicio) {
    const finCalc = fin ?? `${String((Number(inicio.slice(0, 2)) + 1) % 24).padStart(2, '0')}${inicio.slice(2)}`;
    fechas = `${dia}T${inicio}/${dia}T${finCalc}`;
  } else {
    fechas = `${dia}/${diaSiguiente(e.fecha)}`;
  }
  const p = new URLSearchParams({ action: 'TEMPLATE', text: e.titulo, dates: fechas, ctz: ZONA });
  if (e.lugar) p.set('location', e.lugar);
  if (e.detalle) p.set('details', e.detalle);
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}
