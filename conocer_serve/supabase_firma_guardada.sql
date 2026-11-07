-- ============================================================================
--  Firma guardada del evaluador
--  Permite que el evaluador guarde su firma una vez y la reutilice al firmar
--  planes, diagnósticos y juicios. Solo se usa si el super admin enciende
--  "Firma guardada" en Configuración (apagada por defecto); mientras tanto
--  estas columnas quedan vacías y no cambian nada visible.
--  La firma se guarda como imagen (data URL PNG). Solo la lee y la escribe
--  el backend con service_role; el usuario puede borrarla cuando quiera.
--  Idempotente: se puede ejecutar más de una vez.
-- ============================================================================

alter table public.users add column if not exists firma_guardada text;
alter table public.users add column if not exists firma_guardada_at timestamptz;

comment on column public.users.firma_guardada is
  'Firma del evaluador para reutilizar (data URL). Opcional; solo si la configuración global lo permite.';
comment on column public.users.firma_guardada_at is
  'Cuándo se guardó o reemplazó la firma.';
