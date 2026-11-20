-- ============================================================================
--  Integridad de datos (P2 de resiliencia)
--  1) Restricciones UNIQUE: la base de datos impide duplicados aunque lleguen
--     dos peticiones casi al mismo tiempo.
--  2) Funciones atómicas: operaciones de varios pasos que se hacen completas o
--     no se hacen (si algo falla a la mitad, Postgres revierte todo).
--  Idempotente. Si ya hay duplicados, la restricción NO se crea y se avisa con
--  un NOTICE: hay que limpiarlos primero (ver las consultas de revisión abajo).
-- ============================================================================

-- ── 1. Restricciones UNIQUE ─────────────────────────────────────────────────

do $$ begin
  -- Un solo expediente abierto por candidato y estándar.
  if exists (
    select 1 from public.certification_processes
     where status not in ('CANCELADO', 'CIERRE')
     group by participant_id, estandar_id having count(*) > 1
  ) then
    raise notice 'NO se creó cp_un_abierto_por_estandar: hay candidatos con dos expedientes abiertos del mismo estándar.';
  else
    create unique index if not exists cp_un_abierto_por_estandar
      on public.certification_processes(participant_id, estandar_id)
      where status not in ('CANCELADO', 'CIERRE');
  end if;

  -- Un solo expediente por solicitud.
  if exists (
    select 1 from public.certification_processes where application_id is not null
     group by application_id having count(*) > 1
  ) then
    raise notice 'NO se creó cp_una_por_solicitud: hay solicitudes con dos expedientes.';
  else
    create unique index if not exists cp_una_por_solicitud
      on public.certification_processes(application_id) where application_id is not null;
  end if;

  -- Una sola inscripción por persona en cada grupo (capacitación).
  if exists (
    select 1 from public.enrollments group by group_id, participant_id having count(*) > 1
  ) then
    raise notice 'NO se creó enrollments_una_por_grupo: hay personas inscritas dos veces en el mismo grupo.';
  else
    create unique index if not exists enrollments_una_por_grupo on public.enrollments(group_id, participant_id);
  end if;
end $$;

-- Revisión de duplicados (correr a mano si salió algún NOTICE):
--  select participant_id, estandar_id, count(*) from public.certification_processes
--   where status not in ('CANCELADO','CIERRE') group by 1, 2 having count(*) > 1;
--  select application_id, count(*) from public.certification_processes
--   where application_id is not null group by 1 having count(*) > 1;
--  select group_id, participant_id, count(*) from public.enrollments group by 1, 2 having count(*) > 1;

-- ── 2. Funciones atómicas ───────────────────────────────────────────────────

-- Reposición del proceso (dictamen no ratificado): guarda lo evaluado en el
-- dictamen, borra lo de la evaluación anterior, reinicia etapas y evidencias y
-- asigna al evaluador nuevo. Todo o nada.
create or replace function public.reponer_proceso(
  p_process uuid, p_dictamen uuid, p_evaluador uuid, p_etapas text[]
) returns void
language plpgsql as $$
declare
  v_tablas text[] := array['evaluation_plans', 'evaluation_reactivos', 'process_precalificaciones',
    'evaluation_cedulas', 'process_judgments', 'results_presentations', 'survey_responses'];
  v_tabla text;
  v_filas jsonb;
  v_snapshot jsonb := '{}'::jsonb;
begin
  foreach v_tabla in array v_tablas loop
    execute format('select coalesce(jsonb_agg(t), ''[]''::jsonb) from public.%I t where t.process_id = $1', v_tabla)
      into v_filas using p_process;
    v_snapshot := v_snapshot || jsonb_build_object(v_tabla, v_filas);
  end loop;

  update public.process_dictamenes set snapshot = v_snapshot, vigente = false where id = p_dictamen;

  foreach v_tabla in array v_tablas loop
    execute format('delete from public.%I where process_id = $1', v_tabla) using p_process;
  end loop;

  update public.certification_process_stages
     set status = 'pending', started_at = null, completed_at = null, completed_by = null, notes = null, metadata = '{}'::jsonb
   where process_id = p_process and stage_code = any(p_etapas);

  -- El evaluador nuevo revisa otra vez los productos entregados.
  update public.evidences set status = 'pendiente'
   where process_id = p_process and evidence_type not in ('diagnostico', 'documento_firmado');

  update public.certification_processes
     set evaluator_id = p_evaluador, completed_at = null, status = 'DIAGNOSTICO'
   where id = p_process;
end $$;

-- Eliminar un grupo con todos sus candidatos cancelados: expedientes, solicitudes
-- que apuntaban al grupo, sesiones y el grupo, todo o nada.
create or replace function public.eliminar_grupo_cancelado(p_process_ids uuid[], p_group uuid)
returns void
language plpgsql as $$
begin
  if exists (select 1 from public.certification_processes where id = any(p_process_ids) and status <> 'CANCELADO') then
    raise exception 'Solo se puede eliminar un grupo cuando todos sus candidatos están cancelados.';
  end if;
  delete from public.certification_processes where id = any(p_process_ids);
  if p_group is not null then
    update public.course_applications set group_id = null where group_id = p_group;
    delete from public.sessions where group_id = p_group;
    delete from public.groups where id = p_group;
  end if;
end $$;

-- Solo el backend (service_role) las ejecuta.
revoke execute on function public.reponer_proceso(uuid, uuid, uuid, text[]) from public, anon, authenticated;
revoke execute on function public.eliminar_grupo_cancelado(uuid[], uuid) from public, anon, authenticated;

-- REVERSA:
--  drop function if exists public.reponer_proceso(uuid, uuid, uuid, text[]);
--  drop function if exists public.eliminar_grupo_cancelado(uuid[], uuid);
--  drop index if exists public.cp_un_abierto_por_estandar, public.cp_una_por_solicitud, public.enrollments_una_por_grupo;
