-- ============================================================================
--  Sesiones del grupo y asistencia (Fase 6 del plan de Cursos y Grupos)
--  `sessions` ya existe (group_id, session_date, start_time, end_time, topic);
--  se le agregan tipo, lugar y cancelada. La asistencia por sesión va en una
--  tabla nueva, por expediente (certificación) o por inscripción
--  (capacitación, Fase 8): uno de los dos, nunca ambos.
--  Requiere supabase_grupos_reales.sql. Idempotente.
-- ============================================================================

begin;

alter table public.sessions add column if not exists tipo text;
alter table public.sessions add column if not exists lugar text;
alter table public.sessions add column if not exists cancelada boolean not null default false;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sessions_tipo_check') then
    alter table public.sessions add constraint sessions_tipo_check
      check (tipo is null or tipo in ('alineacion', 'diagnostico', 'evaluacion', 'resultados', 'otra'));
  end if;
end $$;

create table if not exists public.session_attendance (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  process_id uuid references public.certification_processes(id) on delete cascade,
  enrollment_id uuid references public.enrollments(id) on delete cascade,
  estado text not null check (estado in ('presente', 'tarde', 'justificado', 'ausente')),
  hora time,
  nota text,
  capturado_at timestamptz not null,
  registrado_at timestamptz not null default now(),
  registrado_por uuid references public.users(id) on delete set null,
  check ((process_id is null) <> (enrollment_id is null)),
  unique (session_id, process_id),
  unique (session_id, enrollment_id)
);
create index if not exists session_attendance_process_idx on public.session_attendance(process_id);
create index if not exists sessions_group_idx on public.sessions(group_id);
-- Solo la usa el backend (service_role), igual que el resto de tablas.
alter table public.session_attendance enable row level security;

commit;

-- REVERSA:
--  drop table if exists public.session_attendance;
--  alter table public.sessions drop constraint if exists sessions_tipo_check;
--  alter table public.sessions drop column if exists tipo, drop column if exists lugar, drop column if exists cancelada;
