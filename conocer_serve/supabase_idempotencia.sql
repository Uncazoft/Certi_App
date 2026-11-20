-- ============================================================================
--  Idempotencia (P1 de resiliencia de red)
--  Cada operación crítica llega con una cabecera Idempotency-Key. Aquí se
--  guarda la clave con el resultado: si la misma operación llega otra vez
--  (reintento tras un corte de red o un doble clic), el servidor devuelve el
--  mismo resultado sin volver a ejecutarla. Las claves caducan a las 24 h.
--  Solo la usa el backend (service_role). Idempotente.
-- ============================================================================

create table if not exists public.idempotencia (
  clave text primary key,
  user_id uuid,
  metodo text not null,
  ruta text not null,
  -- Hash del método, la ruta y el cuerpo: la misma clave con otros datos se rechaza.
  huella text not null,
  estado text not null check (estado in ('procesando', 'completada')),
  status_code integer,
  respuesta jsonb,
  creado_at timestamptz not null default now(),
  expira_at timestamptz not null default (now() + interval '24 hours')
);
create index if not exists idempotencia_expira_idx on public.idempotencia(expira_at);
alter table public.idempotencia enable row level security;

-- REVERSA:
--  drop table if exists public.idempotencia;
