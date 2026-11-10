-- ============================================================================
--  Grupos reales (Fase 1 del plan de Cursos y Grupos)
--  El grupo deja de ser una suma virtual de expedientes (estándar + evaluador)
--  y pasa a ser una fila de `groups` con nombre, sede, modalidad, horario,
--  fechas, cupo y visibilidad. Los expedientes que hoy no tienen grupo se
--  ligan a un grupo "histórico" por curso + evaluador: no se borra nada.
--  Idempotente: se puede ejecutar más de una vez.
--
--  ANTES DE CORRER: revisa las columnas reales de `groups` (los .sql del repo
--  no reflejan la base). Si alguna columna distinta de name, course_id y
--  evaluator_id es NOT NULL sin valor por defecto, el paso 3 fallará y no se
--  aplicará nada (todo va en una transacción):
--
--    select column_name, data_type, is_nullable, column_default
--      from information_schema.columns
--     where table_schema = 'public' and table_name = 'groups'
--     order by ordinal_position;
-- ============================================================================

begin;

-- 1) Datos del grupo (se reutilizan name, code, evaluator_id, start_date,
--    end_date, capacity y status, que ya existen).
alter table public.groups add column if not exists sede text;
alter table public.groups add column if not exists modalidad text;
alter table public.groups add column if not exists horario text;
alter table public.groups add column if not exists visibilidad text not null default 'propia';
alter table public.groups add column if not exists historico boolean not null default false;
alter table public.groups add column if not exists archivado_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'groups_modalidad_check') then
    alter table public.groups add constraint groups_modalidad_check
      check (modalidad is null or modalidad in ('presencial', 'en_linea', 'mixta'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'groups_visibilidad_check') then
    alter table public.groups add constraint groups_visibilidad_check
      check (visibilidad in ('propia', 'integrantes'));
  end if;
end $$;

comment on column public.groups.visibilidad is
  'propia: el candidato no ve a los demás integrantes (por defecto); integrantes: sí los ve.';
comment on column public.groups.historico is
  'Grupo creado al migrar para los expedientes que no tenían grupo.';
comment on column public.groups.archivado_at is
  'Grupo cerrado: ya no aparece para formar ni inscribir. Se puede desarchivar.';

-- 2) Índices para las consultas por curso, evaluador y grupo.
create index if not exists groups_course_idx on public.groups(course_id);
create index if not exists groups_evaluator_idx on public.groups(evaluator_id);
create index if not exists certification_processes_group_idx on public.certification_processes(group_id);

-- 3) Un grupo histórico por (curso, evaluador) con expedientes sin grupo.
insert into public.groups (course_id, evaluator_id, name, historico)
select x.course_id, x.evaluator_id,
       coalesce(c.code, 'Grupo') || ' · ' || coalesce(u.full_name, 'sin evaluador') || ' (histórico)',
       true
  from (select distinct course_id, evaluator_id
          from public.certification_processes
         where group_id is null and course_id is not null) x
  join public.courses c on c.id = x.course_id
  left join public.users u on u.id = x.evaluator_id
 where not exists (
   select 1 from public.groups g
    where g.historico
      and g.course_id = x.course_id
      and g.evaluator_id is not distinct from x.evaluator_id);

-- 4) Ligar esos expedientes a su grupo histórico.
update public.certification_processes cp
   set group_id = g.id
  from public.groups g
 where cp.group_id is null
   and g.historico
   and g.course_id = cp.course_id
   and g.evaluator_id is not distinct from cp.evaluator_id;

-- 5) Comprobación: debe dar 0 (expedientes con curso que siguen sin grupo).
select count(*) as expedientes_sin_grupo
  from public.certification_processes
 where group_id is null and course_id is not null;

commit;

-- ============================================================================
--  REVERSA (solo si hace falta deshacer; no corre sola):
--
--  begin;
--  update public.certification_processes cp set group_id = null
--    from public.groups g where cp.group_id = g.id and g.historico;
--  delete from public.groups where historico;
--  alter table public.groups drop constraint if exists groups_modalidad_check;
--  alter table public.groups drop constraint if exists groups_visibilidad_check;
--  alter table public.groups
--    drop column if exists sede, drop column if exists modalidad,
--    drop column if exists horario, drop column if exists visibilidad,
--    drop column if exists historico, drop column if exists archivado_at;
--  commit;
-- ============================================================================
