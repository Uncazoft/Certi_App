-- ============================================================================
--  Doble aprobación de acciones críticas
--  Con dos o más super admins activos, eliminar un usuario, cerrar todas las
--  sesiones o dar el rol de super admin queda pendiente hasta que OTRO super
--  admin lo apruebe. Sin esta tabla, esas acciones se ejecutan directamente
--  (como hasta ahora), así que ejecutarla no rompe nada.
--  Idempotente: se puede ejecutar más de una vez.
-- ============================================================================

create table if not exists public.approval_requests (
  id            uuid primary key default gen_random_uuid(),
  action        text not null check (action in ('USER_DELETE', 'GLOBAL_REVOKE', 'GRANT_SUPER_ADMIN')),
  payload       jsonb not null default '{}'::jsonb,
  resumen       text not null,
  motivo        text not null,
  status        text not null default 'pendiente'
                check (status in ('pendiente', 'ejecutando', 'ejecutada', 'fallida', 'rechazada', 'cancelada', 'vencida')),
  requested_by  uuid not null references public.users (id),
  decided_by    uuid references public.users (id),
  decided_at    timestamptz,
  executed_at   timestamptz,
  result        jsonb,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now(),
  -- Separación de funciones también en la base: nadie decide su propia solicitud.
  constraint approval_requests_decide_otro check (decided_by is null or decided_by <> requested_by or status = 'cancelada')
);

create index if not exists approval_requests_status_idx on public.approval_requests (status, created_at desc);

alter table public.approval_requests enable row level security;
