-- ============================================================================
--  Inscripción suspendida (Fase 2 del plan de Cursos y Grupos)
--  Un expediente suspendido conserva todo, pero no aparece en "Te toca" ni
--  recibe recordatorios. Es reversible (reactivar). Lo decide la
--  administración desde la pestaña Participantes del grupo.
--  Requiere supabase_grupos_reales.sql. Idempotente.
-- ============================================================================

begin;

alter table public.certification_processes
  add column if not exists inscripcion_estado text not null default 'activa';
alter table public.certification_processes
  add column if not exists suspendido_motivo text;
alter table public.certification_processes
  add column if not exists suspendido_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cp_inscripcion_estado_check') then
    alter table public.certification_processes add constraint cp_inscripcion_estado_check
      check (inscripcion_estado in ('activa', 'suspendida'));
  end if;
end $$;

comment on column public.certification_processes.inscripcion_estado is
  'activa | suspendida: suspendido no aparece en "Te toca" ni recibe recordatorios; conserva todo.';

commit;

-- REVERSA:
--  alter table public.certification_processes drop constraint if exists cp_inscripcion_estado_check;
--  alter table public.certification_processes
--    drop column if exists inscripcion_estado, drop column if exists suspendido_motivo, drop column if exists suspendido_at;
