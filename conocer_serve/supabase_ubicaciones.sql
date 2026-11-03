-- Respaldo del autollenado por código postal: solo las colonias que ya se usaron,
-- confirmadas con Sepomex. Se consulta cuando la API de Postali no responde.
-- Correr a mano en el SQL Editor de Supabase. No borra información.

CREATE TABLE IF NOT EXISTS public.ubicaciones (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_postal text NOT NULL CHECK (codigo_postal ~ '^\d{5}$'),
  colonia       text NOT NULL CHECK (char_length(colonia) <= 150),
  municipio     text CHECK (char_length(municipio) <= 150),
  ciudad        text CHECK (char_length(ciudad) <= 150),
  estado        text CHECK (char_length(estado) <= 100),
  -- Sin borrado en cascada: quitar un usuario no debe borrar el catálogo.
  created_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (codigo_postal, colonia)
);
ALTER TABLE public.ubicaciones ENABLE ROW LEVEL SECURITY;
