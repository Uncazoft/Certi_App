-- ============================================================================
--  Modo grupo (como Moodle: la configuración vive en el curso/grupo y la leen
--  todos los inscritos; no hay una copia por alumno).
--  En un expediente que pertenece a un grupo, el evaluador configura UNA vez
--  para todos:
--   · etapas_visibles: las etapas que ve todo el grupo (sin excepciones).
--   · config.diagnostico_modalidad: modalidad del diagnóstico del grupo.
--   · config.plan: plan de evaluación del grupo (cada candidato lo acepta).
--  Evidencias, firmas, juicio y resultados siguen siendo de cada candidato.
--  Los expedientes sin grupo siguen funcionando de forma individual.
--  Requiere supabase_grupos_reales.sql. Idempotente.
-- ============================================================================

begin;

alter table public.groups add column if not exists etapas_visibles text[] not null default '{}';
alter table public.groups add column if not exists config jsonb not null default '{}'::jsonb;

comment on column public.groups.etapas_visibles is
  'Etapas que ve todo el grupo (además de Derechos y obligaciones, que siempre se ve).';
comment on column public.groups.config is
  'Configuración del grupo: { diagnostico_modalidad, plan: { planned_start, planned_end, location, modality, criteria, enviado } }';

-- Nadie pierde lo que ya veía: cada grupo arranca con las etapas que tenía
-- habilitadas cualquiera de sus integrantes en curso.
update public.groups g
   set etapas_visibles = sub.etapas
  from (
    select cp.group_id, array_agg(distinct s.stage_code) as etapas
      from public.certification_processes cp
      join public.certification_process_stages s on s.process_id = cp.id
     where cp.group_id is not null
       and cp.status not in ('CANCELADO', 'CIERRE')
       and coalesce((s.metadata ->> 'candidate_enabled')::boolean, false)
     group by cp.group_id
  ) sub
 where g.id = sub.group_id
   and g.etapas_visibles = '{}';

commit;

-- REVERSA:
--  alter table public.groups drop column if exists etapas_visibles, drop column if exists config;
