-- ============================================================
-- Documentos del evaluador y corrección de encuestas.
-- Idempotente. Correr en el SQL Editor de Supabase DESPUÉS de
-- supabase_formatos_conocer.sql.
-- ============================================================

-- 1) Expediente del evaluador (lámina "Evaluadores" de App CONOCER)
CREATE TABLE IF NOT EXISTS public.evaluator_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  type           text NOT NULL CHECK (type IN (
                   'INE', 'CURP', 'FOTOGRAFIA', 'CURRICULUM', 'CONSTANCIA_ESTUDIOS',
                   'CERTIFICADO', 'SITUACION_FISCAL', 'DATOS_BANCARIOS')),
  file_path      text NOT NULL,
  file_name      text NOT NULL,
  mime_type      text,
  size_bytes     bigint,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'validated', 'rejected')),
  motivo_rechazo text,
  reviewed_by    uuid REFERENCES public.users(id),
  reviewed_at    timestamptz,
  uploaded_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS evaluator_documents_user_idx ON public.evaluator_documents (user_id, type);

-- Sin políticas: solo el backend (service_role) puede leerla.
ALTER TABLE public.evaluator_documents ENABLE ROW LEVEL SECURITY;

-- Bucket privado, separado del de candidatos: guarda datos fiscales y bancarios.
INSERT INTO storage.buckets (id, name, public)
VALUES ('evaluator-documents', 'evaluator-documents', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- 2) Encuestas: los formatos piden fecha y firma; la encuesta 2 admite corrección autorizada.
ALTER TABLE public.survey_responses
  ADD COLUMN IF NOT EXISTS fecha_respuesta date,
  ADD COLUMN IF NOT EXISTS firma           text,
  ADD COLUMN IF NOT EXISTS edit_enabled    boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS history         jsonb   NOT NULL DEFAULT '[]'::jsonb;

-- 3) Candidato: folio interno del registro general y motivo de revisión de sus documentos.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS folio_interno text;
CREATE UNIQUE INDEX IF NOT EXISTS users_folio_interno_key ON public.users (folio_interno) WHERE folio_interno IS NOT NULL;
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS observaciones text;

-- 4) Avisos dirigidos a una persona (quien sigue en el proceso).
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS target_user_id uuid REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_target_role_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_target_role_check
  CHECK (target_role = ANY (ARRAY['ADMIN','SUPER_ADMIN','USER']));
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications (target_user_id, read, created_at DESC);

-- 5) Solicitudes de cotización del módulo público.
CREATE TABLE IF NOT EXISTS public.quote_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre        text NOT NULL,
  correo        text NOT NULL,
  telefono      text,
  organizacion  text,
  estandar      text,
  participantes integer,
  mensaje       text,
  status        text NOT NULL DEFAULT 'nueva' CHECK (status IN ('nueva', 'atendida')),
  attended_by   uuid REFERENCES public.users(id),
  attended_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.quote_requests ENABLE ROW LEVEL SECURITY;

-- 6) Nuevos tipos de evidencia. NOT VALID no revisa las filas que ya existen.
ALTER TABLE public.evidences DROP CONSTRAINT IF EXISTS evidences_evidence_type_check;
ALTER TABLE public.evidences ADD CONSTRAINT evidences_evidence_type_check
  CHECK (evidence_type IN ('diagnostico', 'producto', 'historica', 'foto_evaluacion', 'documento_firmado')) NOT VALID;

-- 7) Evita duplicados por acciones simultáneas. Si ya hay duplicados no se crea
--    el índice y se avisa, para revisarlos a mano sin borrar información.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.evaluation_reactivos GROUP BY process_id, reactivo_id HAVING count(*) > 1) THEN
    RAISE NOTICE 'evaluation_reactivos tiene duplicados: revisar antes de crear el índice único.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS evaluation_reactivos_process_reactivo_key ON public.evaluation_reactivos (process_id, reactivo_id);
  END IF;
  IF EXISTS (SELECT 1 FROM public.survey_responses GROUP BY process_id, survey_definition_id HAVING count(*) > 1) THEN
    RAISE NOTICE 'survey_responses tiene duplicados: revisar antes de crear el índice único.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS survey_responses_process_survey_key ON public.survey_responses (process_id, survey_definition_id);
  END IF;
END $$;
