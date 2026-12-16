-- ============================================================================
-- Los documentos del candidato (INE, CURP, fotografía…) no se guardaban.
--
-- La tabla public.documents conservaba reglas de un esquema viejo que el código
-- nunca usó: document_type_id obligatorio (document_types está vacía) y estados
-- en español. Cada subida fallaba al guardar el registro (409) y el backend
-- borraba el archivo recién subido al bucket "documents".
--
-- Además, el bucket "evidences" aceptaba hasta 10 MB y la app permite 20 MB en
-- evidencias (video MP4 de ~1 minuto).
--
-- Idempotente.
-- ============================================================================

ALTER TABLE public.documents ALTER COLUMN document_type_id DROP NOT NULL;

ALTER TABLE public.documents DROP CONSTRAINT IF EXISTS documents_status_check;
UPDATE public.documents SET status = CASE status
  WHEN 'pendiente' THEN 'pending' WHEN 'aprobado' THEN 'validated'
  WHEN 'rechazado' THEN 'rejected' WHEN 'requiere_correccion' THEN 'rejected' ELSE status END;
ALTER TABLE public.documents ALTER COLUMN status SET DEFAULT 'pending';
ALTER TABLE public.documents ADD CONSTRAINT documents_status_check
  CHECK (status IN ('pending', 'validated', 'rejected'));

UPDATE storage.buckets SET file_size_limit = 20 * 1024 * 1024 WHERE id = 'evidences';
