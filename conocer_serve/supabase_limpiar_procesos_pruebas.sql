-- ============================================================
-- LIMPIEZA PARA PRUEBAS — borra TODOS los grupos y TODOS los procesos de
-- certificación (en curso, concluidos y cancelados) con todo lo que cuelga
-- de ellos, para volver a probar el flujo desde "Formar grupo".
--
-- SE CONSERVA: usuarios, participantes, fichas de registro (siguen
-- validadas y vuelven a quedar disponibles para formar grupo), documentos
-- de los candidatos, estándares, instrumentos (IEC), exámenes diagnóstico,
-- cursos, contenido de capacitación, acreditaciones de evaluadores y la
-- bitácora de auditoría (es inmutable).
--
-- ⚠️ NO SE PUEDE DESHACER. Úsalo solo en el entorno de pruebas.
-- Todo corre en una transacción: si algo falla, no se borra nada.
-- ============================================================

-- ── 0) (Opcional) Ver cuánto se va a borrar antes de correr el resto ──
-- select 'grupos' as tabla, count(*) from public.groups
-- union all select 'procesos', count(*) from public.certification_processes
-- union all select 'solicitudes (course_applications)', count(*) from public.course_applications
-- union all select 'evidencias', count(*) from public.evidences
-- union all select 'certificados', count(*) from public.certificates;

begin;

do $$
declare
  t text;
begin
  -- 1) Todo lo que cuelga de cada proceso (se omite la tabla si en tu BD no existe).
  foreach t in array array[
    'session_attendance',          -- asistencia a sesiones
    'process_precalificaciones',
    'process_dictamenes',
    'survey_responses',            -- encuestas respondidas
    'validation_logs',
    'certificates',                -- constancias/certificados emitidos
    'certificate_requests',        -- trámites de certificado
    'results_presentations',
    'process_judgments',           -- juicios de competencia
    'evaluation_cedulas',
    'evaluation_reactivos',        -- respuestas del instrumento
    'evidences',                   -- evidencias (registros; ver nota de Storage abajo)
    'evaluation_plans',
    'commitment_letters',
    'diagnostics',
    'process_rights_obligations',
    'certification_process_stages'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('delete from public.%I', t);
      raise notice 'Vaciada: %', t;
    end if;
  end loop;

  -- 2) Los procesos (expedientes) de todos los candidatos.
  delete from public.certification_processes;

  -- 3) Inscripciones de certificación (las que vienen de un grupo o de una
  --    solicitud). Las inscripciones de capacitación no se tocan.
  create temporary table _enr_borrar on commit drop as
    select id from public.enrollments where group_id is not null or application_id is not null;

  foreach t in array array['attendance', 'enrollment_forms', 'evaluacion_reactivos', 'constancias', 'course_item_progress'] loop
    if to_regclass('public.' || t) is not null then
      execute format('delete from public.%I where enrollment_id in (select id from _enr_borrar)', t);
    end if;
  end loop;
  delete from public.enrollments where id in (select id from _enr_borrar);

  -- 4) Sesiones de los grupos (y su asistencia).
  if to_regclass('public.attendance') is not null then
    delete from public.attendance where session_id in (select id from public.sessions where group_id is not null);
  end if;
  delete from public.sessions where group_id is not null;

  -- 5) Solicitudes creadas al formar grupo (las fichas vuelven a quedar disponibles).
  delete from public.course_applications;

  -- 6) Los grupos.
  delete from public.groups;

  raise notice 'Limpieza terminada.';
end $$;

-- ── 7) (Opcional) Convocatorias — descomenta si también quieres borrarlas ──
-- delete from public.convocatorias;

-- ── 8) (Opcional) Notificaciones viejas de esos procesos — descomenta para vaciar las de todos ──
-- delete from public.notifications;

commit;

-- ── Verificación: todo debe dar 0 ──
select 'grupos' as tabla, count(*) from public.groups
union all select 'procesos', count(*) from public.certification_processes
union all select 'solicitudes', count(*) from public.course_applications
union all select 'evidencias', count(*) from public.evidences;

-- NOTA — archivos en Storage: este script borra los REGISTROS de evidencias,
-- pero los archivos siguen en el bucket "evidences". Supabase no permite
-- borrarlos con SQL; para liberarlos ve a Storage → evidences → selecciona
-- las carpetas (una por proceso) → Delete. No es obligatorio para las pruebas.
