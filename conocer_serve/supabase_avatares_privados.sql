-- Fotos de perfil privadas: el bucket `avatars` deja de ser público y la app las
-- entrega con URL firmadas de 1 hora (ver src/common/archivos/avatares.ts).
-- Correr a mano en el SQL Editor de Supabase, DESPUÉS de desplegar el backend
-- nuevo. No borra fotos ni usuarios.

-- 1) Revisar primero si hay políticas que permitan leer el bucket sin sesión.
--    Un bucket privado con una política de lectura abierta seguiría exponiendo
--    las fotos por la API de Storage. El backend usa service_role y no las necesita.
SELECT policyname, cmd, roles, qual
FROM pg_policies
WHERE schemaname = 'storage' AND tablename = 'objects'
  AND (qual ILIKE '%avatars%' OR with_check ILIKE '%avatars%');

-- Si la consulta anterior muestra una política de SELECT para anon/public sobre
-- `avatars`, quítala sustituyendo su nombre:
-- DROP POLICY "nombre de la política" ON storage.objects;

-- 2) Bucket privado: desde aquí, una URL pública de avatar deja de funcionar.
UPDATE storage.buckets SET public = false WHERE id = 'avatars';

-- 3) (Opcional) Dejar en users.avatar_url solo la ruta dentro del bucket.
--    No es necesario: el backend también entiende las URL públicas que ya
--    estaban guardadas. Sirve para que la columna no conserve URLs que ya no
--    abren nada.
UPDATE public.users
SET avatar_url = split_part(substring(avatar_url FROM '/avatars/(.*)$'), '?', 1)
WHERE avatar_url ~ '^https?://.*/avatars/';

-- Comprobación: ninguna fila debería conservar una URL completa.
SELECT count(*) AS urls_completas FROM public.users WHERE avatar_url ~ '^https?://';
