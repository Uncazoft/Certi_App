-- Comentarios del cliente: pre-calificación y baterías de preguntas.
-- Correr a mano en el SQL Editor de Supabase, después de
-- supabase_formatos_conocer.sql y supabase_documentos_evaluador_encuestas.sql.
-- No borra información y se puede correr más de una vez.

-- 1) Pre-calificación: resultado previo al juicio definitivo, con copia de lo evaluado
--    e historial de correcciones (quién, cuándo, qué cambió y por qué).
CREATE TABLE IF NOT EXISTS public.process_precalificaciones (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  process_id          uuid NOT NULL UNIQUE REFERENCES public.certification_processes(id) ON DELETE CASCADE,
  puntaje_obtenido    numeric NOT NULL,
  puntaje_minimo      numeric,
  juicio_sugerido     text,
  criterios_total     integer NOT NULL DEFAULT 0,
  criterios_cubiertos integer NOT NULL DEFAULT 0,
  data                jsonb NOT NULL DEFAULT '{}'::jsonb,
  correcciones        jsonb NOT NULL DEFAULT '[]'::jsonb,
  issued_by           uuid REFERENCES public.users(id),
  issued_at           timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.process_precalificaciones ENABLE ROW LEVEL SECURITY;

-- 2) Baterías: preguntas de un reactivo de cuestionario o de situación emergente.
CREATE TABLE IF NOT EXISTS public.reactivo_preguntas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reactivo_id uuid NOT NULL REFERENCES public.reactivos(id) ON DELETE CASCADE,
  orden       integer NOT NULL,
  enunciado   text NOT NULL,
  opciones    jsonb NOT NULL DEFAULT '[]'::jsonb,
  correcta    text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reactivo_id, orden)
);
ALTER TABLE public.reactivo_preguntas ENABLE ROW LEVEL SECURITY;

-- 3) Lo aplicado en cada expediente: copia de las preguntas y respuestas del candidato.
--    Solo la leen evaluador y administración: contiene las respuestas correctas.
ALTER TABLE public.evaluation_reactivos ADD COLUMN IF NOT EXISTS bateria jsonb;
