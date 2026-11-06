-- ============================================================================
--  Configuración global del sistema
--  Una fila por clave; hoy solo 'global' (modo mantenimiento y módulos
--  públicos). Sin secretos: esos viven en variables de entorno.
--  El historial de cambios queda en audit_logs (acción CONFIG_CHANGED).
--  Sin la fila, el backend usa valores por defecto: todo encendido y sin
--  mantenimiento, así que ejecutar esta migración no cambia nada visible.
--  Idempotente: se puede ejecutar más de una vez.
-- ============================================================================

create table if not exists public.system_settings (
  key         text primary key,
  value       jsonb not null default '{}'::jsonb,
  updated_by  uuid references public.users (id) on delete set null,
  updated_at  timestamptz not null default now()
);

comment on table public.system_settings is
  'Configuración global (modo mantenimiento, módulos públicos). Solo la escribe el backend con service_role.';

-- Solo el backend (service_role) la usa; sin políticas, nadie más la lee ni la escribe.
alter table public.system_settings enable row level security;
