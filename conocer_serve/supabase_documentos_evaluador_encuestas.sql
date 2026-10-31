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
