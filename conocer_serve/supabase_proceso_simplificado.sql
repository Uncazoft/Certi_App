-- ============================================================
-- PROCESO DE CERTIFICACIÓN SIMPLIFICADO — correr una sola vez en el
-- SQL Editor de Supabase (después de MIGRACION_PENDIENTE.sql).
--
-- Basado en el "Proceso General" de la alineación CONOCER y en la
-- estructura del Instrumento de Evaluación de Competencia (IEC):
--   1 Derechos y obligaciones · 2 Diagnóstico · 3 Carta compromiso ·
--   4 Preparación de la evaluación · 5 Recopilación de evidencias ·
--   6 Emisión de juicio · 7 Presentación de resultados · 8 Trámite de certificado
-- Es idempotente: se puede volver a correr sin romper nada.
-- ============================================================

-- 1) Ficha técnica del Estándar de Competencia (la diapositiva del EC):
--    publicación en el DOF, nivel, propósito, puntaje mínimo, elementos.
ALTER TABLE public.estandares ADD COLUMN IF NOT EXISTS fecha_dof date;
ALTER TABLE public.estandares ADD COLUMN IF NOT EXISTS nivel text;
ALTER TABLE public.estandares ADD COLUMN IF NOT EXISTS proposito text;
-- Suma mínima de pesos para ser declarado COMPETENTE (ej. 96.86 en EC1282).
ALTER TABLE public.estandares ADD COLUMN IF NOT EXISTS puntaje_minimo numeric CHECK (puntaje_minimo IS NULL OR puntaje_minimo >= 0);
ALTER TABLE public.estandares ADD COLUMN IF NOT EXISTS url_estandar text;
-- [{ "numero": 1, "nombre": "Definir el plan de trabajo..." }, ...]
ALTER TABLE public.estandares ADD COLUMN IF NOT EXISTS elementos jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 2) Cada instrumento del IEC es de un tipo: Guía de observación
--    (desempeños), Lista de cotejo (productos) o Cuestionario
--    (conocimientos). La lista de cotejo indica el PRODUCTO que el
--    candidato debe subir.
ALTER TABLE public.guias_observacion ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'guia_observacion';
DO $$ BEGIN
  ALTER TABLE public.guias_observacion
    ADD CONSTRAINT guias_observacion_tipo_check
    CHECK (tipo = ANY (ARRAY['guia_observacion'::text, 'lista_cotejo'::text, 'cuestionario'::text]));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE public.guias_observacion ADD COLUMN IF NOT EXISTS producto text;
ALTER TABLE public.guias_observacion ADD COLUMN IF NOT EXISTS elemento integer CHECK (elemento IS NULL OR elemento > 0);

-- 2b) Criterio de evaluación de cada reactivo (D1E1, P1E2, C1E1, AHV1E1…),
--     tal como viene en la columna "Criterio" del Excel del IEC.
ALTER TABLE public.reactivos ADD COLUMN IF NOT EXISTS criterio text;

-- 3) La evidencia que sube el candidato queda ligada al producto (lista
--    de cotejo) que está entregando.
ALTER TABLE public.evidences ADD COLUMN IF NOT EXISTS guia_id uuid REFERENCES public.guias_observacion(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_evidences_guia ON public.evidences(guia_id);

-- 4) Etapas: de 13 a 8. Las que se fusionan se desactivan (no se borran,
--    así los procesos existentes conservan su historial):
--    · Plan de evaluación        → dentro de "Preparación de la evaluación"
--    · Instrumento de evaluación → dentro de "Recopilación de evidencias"
--    · Cédula de evaluación      → se genera en "Emisión de juicio"
--    · Encuestas                 → dentro de "Presentación de resultados"
UPDATE public.certification_stage_catalog SET is_active = false
WHERE code IN ('PLAN_EVALUACION', 'INSTRUMENTO_EVALUACION', 'CEDULA_EVALUACION',
               'ENCUESTA_SATISFACCION', 'ENCUESTA_PROCESO_CERTIFICACION');

UPDATE public.certification_stage_catalog SET name = 'Derechos y obligaciones',
  description = 'El candidato acusa recibo de sus derechos y obligaciones.' WHERE code = 'DERECHOS_OBLIGACIONES';
UPDATE public.certification_stage_catalog SET name = 'Diagnóstico',
  description = 'El candidato responde el examen diagnóstico oficial del estándar; el evaluador lo revisa.' WHERE code = 'DIAGNOSTICO';
UPDATE public.certification_stage_catalog SET name = 'Carta compromiso',
  description = 'El candidato firma la carta compromiso.' WHERE code = 'CARTA_COMPROMISO';
UPDATE public.certification_stage_catalog SET name = 'Preparación de la evaluación',
  description = 'El evaluador fija fecha, lugar y modalidad; el candidato conoce qué productos y desempeños se le evaluarán.' WHERE code = 'PREPARACION_EVALUACION';
UPDATE public.certification_stage_catalog SET name = 'Recopilación de evidencias',
  description = 'El candidato sube sus productos y el evaluador aplica el instrumento de evaluación.' WHERE code = 'RECOPILACION_EVIDENCIAS';
UPDATE public.certification_stage_catalog SET name = 'Emisión de juicio',
  description = 'Se genera la cédula de evaluación y el evaluador emite el juicio de competencia.' WHERE code = 'EMISION_JUICIO';
UPDATE public.certification_stage_catalog SET name = 'Presentación de resultados',
  description = 'El candidato revisa su cédula, manifiesta su conformidad y responde la encuesta.' WHERE code = 'PRESENTACION_RESULTADOS';
UPDATE public.certification_stage_catalog SET name = 'Trámite de certificado',
  description = 'El administrador gestiona la emisión del certificado.' WHERE code = 'TRAMITE_CERTIFICADO';

-- 5) Procesos existentes: si ya tenían el plan aprobado/propuesto, la
--    etapa de preparación queda completada para no bloquearlos.
UPDATE public.certification_process_stages s
SET status = 'completed', completed_at = COALESCE(s.completed_at, now())
FROM public.evaluation_plans p
WHERE s.process_id = p.process_id
  AND s.stage_code = 'PREPARACION_EVALUACION'
  AND s.status <> 'completed'
  AND p.status IN ('propuesto', 'aprobado');

-- 6) Recarga el caché de esquema de la API de Supabase (PostgREST) para que
--    vea las columnas nuevas de inmediato.
NOTIFY pgrst, 'reload schema';
