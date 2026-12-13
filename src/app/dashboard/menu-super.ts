/**
 * Menú del Super Admin. Supervisa el sistema; lo operativo (fichas, grupos,
 * capacitación, ratificación, certificados y formularios) es del Admin.
 */
export const QUITADAS_SUPER = ['solicitudes', 'solicitudes-certificacion', 'capacitacion', 'dictamen', 'certificados', 'formularios'];

export type SubSistema = 'estado' | 'configuracion' | 'auditoria';

/** Pestañas que antes eran sueltas y ahora viven dentro de "Sistema" (enlaces viejos y ?tab= siguen funcionando). */
export const SUB_SISTEMA: Record<string, SubSistema> = {
  'centro-control': 'estado',
  configuracion: 'configuracion',
  auditoria: 'auditoria',
};
