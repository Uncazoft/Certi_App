-- ============================================================================
--  Unirse a un grupo con código (Fase 7 del plan de Cursos y Grupos)
--  El candidato con su ficha validada escribe el código del grupo y entra
--  solo (Moodle: enrol_self con "group enrolment key"). La administración
--  abre o cierra la inscripción, fija fechas y puede regenerar el código.
--  Requiere supabase_grupos_reales.sql. Idempotente.
-- ============================================================================

begin;

alter table public.groups add column if not exists clave_inscripcion text;
alter table public.groups add column if not exists inscripcion_abierta boolean not null default false;
alter table public.groups add column if not exists inscripcion_desde timestamptz;
alter table public.groups add column if not exists inscripcion_hasta timestamptz;
create unique index if not exists groups_clave_inscripcion_key on public.groups(clave_inscripcion) where clave_inscripcion is not null;

comment on column public.groups.clave_inscripcion is
  'Código de 8 caracteres para que el candidato se una solo. Secreto: solo lo ve la administración.';

commit;

-- REVERSA:
--  drop index if exists public.groups_clave_inscripcion_key;
--  alter table public.groups drop column if exists clave_inscripcion, drop column if exists inscripcion_abierta,
--    drop column if exists inscripcion_desde, drop column if exists inscripcion_hasta;
