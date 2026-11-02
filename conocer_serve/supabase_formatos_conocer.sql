-- ============================================================
-- FORMATOS CONOCER — correr una sola vez en el SQL Editor de Supabase
-- (después de supabase_proceso_simplificado.sql). Es idempotente.
--
-- Alinea el sistema con los formatos de la ECE: ratificación del juicio,
-- seguimiento del certificado oficial, encuestas 1 y 2 reales,
-- situaciones emergentes y corrección de fichas rechazadas.
-- ============================================================

-- 1) Roles: la ratificación del juicio la hacen los administradores, sin rol propio.
--    Si una versión anterior de este archivo ya agregó GRUPO_DICTAMEN, se retira.
--    Con usuarios en ese rol no se toca nada: hay que reasignarlos antes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users WHERE role = 'GRUPO_DICTAMEN') THEN
    RAISE NOTICE 'Hay usuarios con rol GRUPO_DICTAMEN: reasígnalos y vuelve a correr este archivo.';
  ELSE
    ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE public.users ADD CONSTRAINT users_role_check
      CHECK (role = ANY (ARRAY['SUPER_ADMIN','ADMIN','EVALUADOR','CANDIDATO']));
  END IF;
END $$;

-- 2) Ficha rechazada: motivo visible para que el candidato la corrija
ALTER TABLE public.fichas_registro ADD COLUMN IF NOT EXISTS motivo_rechazo text;

-- 3) Situación emergente: se evalúa por observación o por cuestionario
ALTER TABLE public.evaluation_reactivos ADD COLUMN IF NOT EXISTS modalidad text;
DO $$ BEGIN
  ALTER TABLE public.evaluation_reactivos
    ADD CONSTRAINT evaluation_reactivos_modalidad_check
    CHECK (modalidad IS NULL OR modalidad = ANY (ARRAY['observacion'::text, 'cuestionario'::text]));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 4) Retroalimentación por criterio (hoja "Catálogos" del Excel del IEC)
ALTER TABLE public.estandares ADD COLUMN IF NOT EXISTS retroalimentacion jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 5) Ratificaciones del juicio, hechas por un administrador. Una reposición deja la fila anterior
--    con vigente = false, para conservar el historial.
CREATE TABLE IF NOT EXISTS public.process_dictamenes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  process_id      uuid NOT NULL REFERENCES public.certification_processes(id) ON DELETE CASCADE,
  decision        text NOT NULL CHECK (decision = ANY (ARRAY['ratificado'::text, 'no_ratificado'::text])),
  notas           text,
  evaluator_id    uuid REFERENCES public.users(id),
  judgment_result text,
  snapshot        jsonb NOT NULL DEFAULT '{}'::jsonb,
  vigente         boolean NOT NULL DEFAULT true,
  decided_by      uuid REFERENCES public.users(id),
  decided_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_process_dictamenes_process ON public.process_dictamenes(process_id, vigente);
ALTER TABLE public.process_dictamenes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "process_dictamenes_no_public_access" ON public.process_dictamenes;
CREATE POLICY "process_dictamenes_no_public_access" ON public.process_dictamenes
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

-- 6) Seguimiento del certificado oficial. Sin fechas límite: el trámite puede
--    durar horas o semanas.
ALTER TABLE public.certificate_requests ADD COLUMN IF NOT EXISTS tramite_estado text NOT NULL DEFAULT 'pendiente';
DO $$ BEGIN
  ALTER TABLE public.certificate_requests
    ADD CONSTRAINT certificate_requests_tramite_estado_check
    CHECK (tramite_estado = ANY (ARRAY['pendiente'::text, 'enviado_ece'::text, 'solicitado_conocer'::text, 'expedido'::text, 'entregado'::text]));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE public.certificate_requests ADD COLUMN IF NOT EXISTS folio_oficial text;
ALTER TABLE public.certificate_requests ADD COLUMN IF NOT EXISTS fecha_expedicion date;
ALTER TABLE public.certificate_requests ADD COLUMN IF NOT EXISTS fecha_entrega date;
ALTER TABLE public.certificate_requests ADD COLUMN IF NOT EXISTS modalidad_entrega text;
DO $$ BEGIN
  ALTER TABLE public.certificate_requests
    ADD CONSTRAINT certificate_requests_modalidad_entrega_check
    CHECK (modalidad_entrega IS NULL OR modalidad_entrega = ANY (ARRAY['fisica'::text, 'digital'::text, 'fisica_digital'::text]));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE public.certificate_requests ADD COLUMN IF NOT EXISTS con_foto boolean;

-- 7) Etapas: se agrega la ratificación y la encuesta 2 vuelve a ser etapa propia.
--    Se recorre de mayor a menor por si stage_order tiene restricción UNIQUE.
UPDATE public.certification_stage_catalog SET stage_order = 14, is_active = true,
  name = 'Encuesta del proceso de certificación',
  description = 'El candidato responde la encuesta al recibir su certificado.'
  WHERE code = 'ENCUESTA_PROCESO_CERTIFICACION';
UPDATE public.certification_stage_catalog SET stage_order = 13 WHERE code = 'ENCUESTA_SATISFACCION';
UPDATE public.certification_stage_catalog SET stage_order = 12,
  description = 'Trámite ante la ECE/OC y seguimiento del certificado oficial que emite CONOCER.'
  WHERE code = 'TRAMITE_CERTIFICADO';
INSERT INTO public.certification_stage_catalog (code, name, description, stage_order, is_active)
VALUES ('RATIFICACION_DICTAMEN', 'Ratificación del juicio',
        'Un administrador ratifica el juicio o se repone el proceso con otro evaluador.', 11, true)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description,
  stage_order = EXCLUDED.stage_order, is_active = true;

-- Procesos abiertos: reciben las etapas nuevas
INSERT INTO public.certification_process_stages (process_id, stage_code, status)
SELECT p.id, c.code, 'pending'
FROM public.certification_processes p
CROSS JOIN public.certification_stage_catalog c
WHERE c.code IN ('RATIFICACION_DICTAMEN', 'ENCUESTA_PROCESO_CERTIFICACION')
  AND p.status NOT IN ('CIERRE', 'CANCELADO')
  AND NOT EXISTS (
    SELECT 1 FROM public.certification_process_stages s
    WHERE s.process_id = p.id AND s.stage_code = c.code
  );

-- 8) Encuestas reales de la ECE (escala de 4 opciones). "invertida" marca la
--    pregunta donde estar de acuerdo es negativo: se usa al promediar satisfacción.
INSERT INTO public.survey_definitions (code, name, description, stage_code, questions, version, is_active)
VALUES
  ('ENCUESTA_SATISFACCION',
   'Encuesta de Satisfacción del Proceso de Evaluación de Competencia',
   'Se responde al recibir los resultados de la evaluación.',
   'ENCUESTA_SATISFACCION',
   '[
     {"key":"q1","label":"¿La presentación del Estándar de Competencia y la aplicación del diagnóstico, fue realizada sin costo para usted?","type":"scale_4"},
     {"key":"q2","label":"¿La información proporcionada fue suficiente para iniciar sin dudas su proceso de evaluación?","type":"scale_4"},
     {"key":"q3","label":"¿Recibió un trato digno y respetuoso durante las etapas del proceso de evaluación?","type":"scale_4"},
     {"key":"q4","label":"¿Fue condicionada a tomar un curso de capacitación previo a la evaluación?","type":"scale_4","invertida":true},
     {"key":"q5","label":"¿Le presentaron, explicaron y acordaron el Plan de Evaluación previo a la evaluación?","type":"scale_4"},
     {"key":"q6","label":"¿Recibió retroalimentación detallada de las etapas y resultados de su evaluación?","type":"scale_4"},
     {"key":"q7","label":"¿El evaluador atendió todas sus dudas?","type":"scale_4"},
     {"key":"q8","label":"¿En caso de haber resultado competente, le informaron los tiempos de entrega del certificado?","type":"scale_4"}
   ]'::jsonb, 2, true),
  ('ENCUESTA_PROCESO_CERTIFICACION',
   'Encuesta de Satisfacción del Proceso de Certificación',
   'Se responde al recibir el certificado.',
   'ENCUESTA_PROCESO_CERTIFICACION',
   '[
     {"key":"q1","label":"¿Le informaron sobre las características que debe cumplir la fotografía para su certificado?","type":"scale_4"},
     {"key":"q2","label":"¿Le dieron información suficiente sobre la publicación de datos personales?","type":"scale_4"},
     {"key":"q3","label":"¿Firmó y corroboró sus datos en la Ficha de Registro?","type":"scale_4"},
     {"key":"q4","label":"¿Recibió su cédula de evaluación con su juicio de competencia?","type":"scale_4"},
     {"key":"q5","label":"¿Le entregaron el certificado de acuerdo con el compromiso de tiempo establecido?","type":"scale_4"},
     {"key":"q6","label":"¿Su certificado se le entregó en la modalidad elegida?","type":"scale_4"},
     {"key":"q7","label":"¿Su certificado fue entregado de acuerdo con su elección de fotografía (con o sin foto)?","type":"scale_4"},
     {"key":"q8","label":"¿El trato recibido fue apegado a transparencia, objetividad, ética, imparcialidad y excelencia en el servicio?","type":"scale_4"},
     {"key":"q9","label":"Recomendaría a otras personas la Certificación de Competencias Laborales.","type":"scale_4"}
   ]'::jsonb, 2, true)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name, description = EXCLUDED.description,
  questions = EXCLUDED.questions, version = EXCLUDED.version, is_active = true;

NOTIFY pgrst, 'reload schema';
