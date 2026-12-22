-- Mejoras de la auditoría QA (dic-2026). Idempotente: se puede correr más de una vez.

-- QA-0092: el índice único global por `code` impedía acreditar a un segundo
-- evaluador en el mismo estándar (409 al agregar). La unicidad es por evaluador.
drop index if exists public.ux_certifications_code;
create unique index if not exists ux_certifications_user_code
  on public.certifications (user_id, code)
  where code is not null;
