import { ForbiddenException } from '@nestjs/common';

/** Roles con facultades de administración. */
export const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN'];

/** Corta la acción si quien la pide no es administrador (403 con el mensaje de siempre). */
export function requireAdmin(user: { role: string }, mensaje = 'No tienes permisos para esta acción.'): void {
  if (!ADMIN_ROLES.includes(user.role)) throw new ForbiddenException(mensaje);
}

/** Corta la acción si quien la pide no es super admin. */
export function requireSuperAdmin(user: { role: string }, mensaje = 'Solo el Super Admin puede realizar esta acción.'): void {
  if (user.role !== 'SUPER_ADMIN') throw new ForbiddenException(mensaje);
}
