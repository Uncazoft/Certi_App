-- ============================================================================
--  Cuestionario en línea: cada cuestionario del IEC (guias_observacion con
--  tipo = 'cuestionario') puede llevar la liga de un formulario externo
--  (Google Forms, Microsoft Forms…) para contestarlo cuando la evaluación
--  no es presencial. Vacío = se aplica presencial en la app, como hasta hoy.
--  Idempotente.
-- ============================================================================

alter table public.guias_observacion add column if not exists url_formulario text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'guias_url_formulario_check') then
    alter table public.guias_observacion add constraint guias_url_formulario_check
      check (url_formulario is null or (tipo = 'cuestionario' and url_formulario ~ '^https://'));
  end if;
end $$;

-- Para deshacer:
--  alter table public.guias_observacion drop constraint if exists guias_url_formulario_check;
--  alter table public.guias_observacion drop column if exists url_formulario;
