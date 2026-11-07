/**
 * Vigencia de las acreditaciones del evaluador (tabla `certifications`):
 * la credencial general (EVALUATOR_CREDENTIAL) y la de cada estándar (STANDARD).
 * Sin lógica de BD: solo clasifica filas ya leídas.
 */

/** Con cuántos días de anticipación se avisa que una acreditación va a vencer. */
export const DIAS_AVISO_VENCIMIENTO = 60;

export type EstadoCredencial = 'vigente' | 'por_vencer' | 'vencida' | 'revocada' | 'cancelada';

export interface CredencialInicio {
  id: string;
  user_id: string;
  tipo: 'EVALUATOR_CREDENTIAL' | 'STANDARD';
  nombre: string;
  estandar_id: string | null;
  codigo: string | null;
  expires_at: string | null;
  estado: EstadoCredencial;
  /** Días que faltan para el vencimiento (negativo si ya venció); null si no vence. */
  dias: number | null;
}

const DIA = 86_400_000;

/** Inicio del día local, para contar días completos. */
function hoy(): number {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function clasificarCredencial(fila: Record<string, any>): CredencialInicio {
  const vence = fila.expires_at ? new Date(fila.expires_at) : null;
  if (vence) vence.setHours(0, 0, 0, 0);
  const dias = vence && !isNaN(vence.getTime()) ? Math.round((vence.getTime() - hoy()) / DIA) : null;
  let estado: EstadoCredencial;
  if (fila.status === 'revocada' || fila.status === 'cancelada') estado = fila.status;
  else if (fila.status === 'vencida' || (dias !== null && dias < 0)) estado = 'vencida';
  else if (dias !== null && dias <= DIAS_AVISO_VENCIMIENTO) estado = 'por_vencer';
  else estado = 'vigente';
  const general = fila.type === 'EVALUATOR_CREDENTIAL';
  return {
    id: fila.id,
    user_id: fila.user_id,
    tipo: general ? 'EVALUATOR_CREDENTIAL' : 'STANDARD',
    nombre: general ? 'Credencial de evaluador' : [fila.code, fila.name].filter(Boolean).join(' · ') || 'Estándar',
    estandar_id: fila.estandar_id ?? null,
    codigo: fila.code ?? null,
    expires_at: fila.expires_at ?? null,
    estado,
    dias,
  };
}

/**
 * Solo la acreditación más reciente de cada tipo/estándar cuenta: si el
 * evaluador ya renovó, la vencida anterior no debe seguir avisando.
 */
export function vigentesPorClave(creds: CredencialInicio[]): CredencialInicio[] {
  const orden: Record<EstadoCredencial, number> = { vigente: 0, por_vencer: 1, vencida: 2, revocada: 3, cancelada: 4 };
  const mejor = new Map<string, CredencialInicio>();
  for (const c of creds) {
    const clave = `${c.user_id}:${c.tipo}:${c.estandar_id ?? c.codigo ?? ''}`;
    const previa = mejor.get(clave);
    const masNueva = !previa
      || orden[c.estado] < orden[previa.estado]
      || (orden[c.estado] === orden[previa.estado] && (c.expires_at ?? '9999') > (previa.expires_at ?? '9999'));
    if (masNueva) mejor.set(clave, c);
  }
  return [...mejor.values()];
}

export const necesitaAviso = (c: CredencialInicio) => c.estado === 'por_vencer' || c.estado === 'vencida';
