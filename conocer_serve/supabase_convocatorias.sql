-- ============================================================================
--  Convocatorias (Fase 5 del plan de Cursos y Grupos)
--  Una convocatoria junta los grupos de una misma campaña (p. ej. "Enero
--  2027 · Monterrey"). Equivale a "agrupamientos" en Moodle. Es opcional:
--  un grupo puede no tener convocatoria.
--  Requiere supabase_grupos_reales.sql. Idempotente.
-- ============================================================================

begin;

create table if not exists public.convocatorias (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  descripcion text,
  inicio date,
  fin date,
  archivada boolean not null default false,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);
-- Solo la usa el backend (service_role), igual que el resto de tablas.
alter table public.convocatorias enable row level security;

alter table public.groups
  add column if not exists convocatoria_id uuid references public.convocatorias(id) on delete set null;
create index if not exists groups_convocatoria_idx on public.groups(convocatoria_id);

commit;

-- REVERSA:
--  alter table public.groups drop column if exists convocatoria_id;
--  drop table if exists public.convocatorias;
