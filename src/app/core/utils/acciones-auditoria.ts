/** Nombre legible de las acciones que registra la auditoría (audit_logs.action). */
const ACCIONES: Record<string, string> = {
  LOGIN_EXITOSO: 'Inicio de sesión',
  LOGIN_FALLIDO: 'Inicio de sesión fallido',
  CUENTA_BLOQUEADA_TEMPORALMENTE: 'Cuenta bloqueada por intentos fallidos',
  LOGIN_RECHAZADO_POR_BLOQUEO: 'Intento con la cuenta bloqueada',
  LOGOUT: 'Cierre de sesión',
  PASSWORD_CHANGED: 'Cambio de contraseña propia',
  SESIONES_REVOCADAS: 'Sesiones de un usuario cerradas',
  SESIONES_REVOCADAS_GLOBAL: 'Cierre de todas las sesiones',
  SESIONES_REVOCADAS_GLOBAL_RECHAZADO: 'Cierre global rechazado (contraseña incorrecta)',
  PASSWORD_RESET_BY_ADMIN: 'Contraseña restablecida por administración',
  USER_ROLE_CHANGED: 'Cambio de rol',
  USER_ACTIVATED: 'Usuario activado',
  USER_DEACTIVATED: 'Usuario desactivado',
  USER_DELETED: 'Usuario eliminado',
  USER_AVATAR_UPDATED: 'Foto de perfil actualizada',
  LANDING_CONTENT_UPDATED: 'Página pública modificada',
  PROCESS_BACKUP_EXPORTED: 'Respaldo de expediente descargado',
  REPORT_EXPORTED: 'Reporte exportado',
  AUDIT_EXPORTED: 'Bitácora de auditoría exportada',
  CONFIG_CHANGED: 'Configuración global modificada',
  APROBACION_SOLICITADA: 'Acción crítica solicitada',
  APROBACION_EJECUTADA: 'Acción crítica aprobada y ejecutada',
  APROBACION_RECHAZADA: 'Acción crítica rechazada',
  APROBACION_CANCELADA: 'Solicitud de acción crítica cancelada',
  APROBACION_FALLIDA: 'Acción crítica aprobada que falló',
  ACCION_CRITICA_DIRECTA: 'Acción crítica sin segunda aprobación',
  GRUPO_ELIMINADO: 'Grupo eliminado',
  GROUP_DELETED: 'Grupo eliminado',
  JUICIO_RATIFICADO: 'Juicio ratificado',
  JUICIO_NO_RATIFICADO: 'Juicio no ratificado',
  EVIDENCE_UPLOADED: 'Evidencia subida',
  EVIDENCE_REVIEWED: 'Evidencia revisada',
  EVIDENCE_DELETED: 'Evidencia eliminada',
  DOCUMENT_UPLOADED: 'Documento subido',
  DOCUMENT_VALIDATED: 'Documento validado',
  DOCUMENT_REJECTED: 'Documento rechazado',
  DOCUMENT_VIEWED: 'Documento consultado',
  FICHA_VIEWED: 'Ficha consultada',
  SOLICITUD_FORMADA_DESDE_FICHA: 'Expediente creado desde ficha',
  EVALUADOR_ASIGNADO: 'Evaluador asignado',
  PRECALIFICACION_EMITIDA: 'Pre-calificación emitida',
};

/** Acciones conocidas, para el filtro de la bitácora. */
export const ACCIONES_CONOCIDAS = Object.keys(ACCIONES);

export function accionAuditoria(accion: string): string {
  return ACCIONES[accion] ?? accion.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}
