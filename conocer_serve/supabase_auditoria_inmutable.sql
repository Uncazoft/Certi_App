-- ============================================================================
--  Auditoría inmutable
--  Impide modificar o borrar registros de public.audit_logs, también con la
--  service_role (que salta RLS pero no triggers). Solo se permite INSERT.
--  Ningún flujo del backend actualiza ni borra audit_logs: solo inserta y lee.
--  Borrar un usuario con auditoría ya falla por la llave foránea (23503), así
--  que este trigger no cambia ese comportamiento.
--  Idempotente: se puede ejecutar más de una vez.
-- ============================================================================

create or replace function public.audit_logs_inmutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'La auditoría es de solo lectura: no se pueden % registros de audit_logs.',
    case tg_op when 'UPDATE' then 'modificar' when 'DELETE' then 'borrar' else 'vaciar' end
    using errcode = '42501';
end;
$$;

drop trigger if exists audit_logs_sin_cambios on public.audit_logs;
create trigger audit_logs_sin_cambios
  before update or delete on public.audit_logs
  for each row execute function public.audit_logs_inmutable();

drop trigger if exists audit_logs_sin_truncate on public.audit_logs;
create trigger audit_logs_sin_truncate
  before truncate on public.audit_logs
  for each statement execute function public.audit_logs_inmutable();

-- Índice para las consultas por fecha del Centro de control y de Auditoría.
create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);
create index if not exists audit_logs_action_created_idx on public.audit_logs (action, created_at desc);
