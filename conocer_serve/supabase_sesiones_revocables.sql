-- ============================================================================
--  Sesiones revocables
--  Un token JWT emitido antes de users.tokens_validos_desde deja de aceptarse.
--  Revocar las sesiones de un usuario = poner esta fecha en ahora.
--  NULL (el valor de todas las cuentas al agregar la columna) = sin revocar:
--  nadie pierde su sesión al ejecutar esta migración.
--  Idempotente: se puede ejecutar más de una vez.
-- ============================================================================

alter table public.users
  add column if not exists tokens_validos_desde timestamptz;

comment on column public.users.tokens_validos_desde is
  'Los tokens emitidos antes de esta fecha se rechazan (cierre de sesiones desde administración).';
