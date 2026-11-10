-- ============================================================================
--  Cursos de capacitación y constancias (Fase 8 del plan de Cursos y Grupos)
--  Un curso es de certificación (como hasta hoy) o de capacitación. Cada
--  curso de capacitación es PRESENCIAL o EN LÍNEA, nunca los dos:
--   · presencial: grupos con sesiones y pase de lista; se termina con la
--     asistencia mínima del curso.
--   · en línea: secciones y elementos (texto, enlace, video, archivo); se
--     termina al completar todos los elementos requeridos.
--  Al terminar se emite una constancia de participación con folio y QR,
--  verificable en /verificar (no es un certificado CONOCER).
--  Requiere supabase_grupos_reales.sql y supabase_sesiones_asistencia.sql.
--  Idempotente.
-- ============================================================================

begin;

-- 1) Tipo y modalidad del curso
alter table public.courses add column if not exists tipo text not null default 'certificacion';
alter table public.courses add column if not exists modalidad_curso text;
alter table public.courses add column if not exists publicado boolean not null default false;
alter table public.courses add column if not exists asistencia_minima integer not null default 80;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'courses_tipo_check') then
    alter table public.courses add constraint courses_tipo_check check (tipo in ('certificacion', 'capacitacion'));
  end if;
  -- Capacitación: presencial o en línea, nunca las dos. Certificación: sin modalidad de curso.
  if not exists (select 1 from pg_constraint where conname = 'courses_modalidad_curso_check') then
    alter table public.courses add constraint courses_modalidad_curso_check check (
      (tipo = 'certificacion' and modalidad_curso is null)
      or (tipo = 'capacitacion' and modalidad_curso in ('presencial', 'en_linea')));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'courses_asistencia_minima_check') then
    alter table public.courses add constraint courses_asistencia_minima_check check (asistencia_minima between 0 and 100);
  end if;
end $$;

-- 2) Contenido en línea (Moodle: course_sections y course_modules)
create table if not exists public.course_sections (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  orden integer not null default 0,
  titulo text not null,
  resumen text,
  visible boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists course_sections_course_idx on public.course_sections(course_id, orden);

create table if not exists public.course_items (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.course_sections(id) on delete cascade,
  orden integer not null default 0,
  tipo text not null check (tipo in ('texto', 'enlace', 'video', 'archivo')),
  titulo text not null,
  -- texto: { texto }; enlace/video/archivo: { url, descripcion }
  contenido jsonb not null default '{}'::jsonb,
  requerido boolean not null default true,
  visible boolean not null default true,
  -- Restricciones (Moodle: availability): desde una fecha y/o tras terminar el elemento anterior.
  disponible_desde date,
  requiere_anterior boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists course_items_section_idx on public.course_items(section_id, orden);

-- 3) Avance por elemento (Moodle: course_modules_completion, con overrideby)
create table if not exists public.course_item_progress (
  item_id uuid not null references public.course_items(id) on delete cascade,
  enrollment_id uuid not null references public.enrollments(id) on delete cascade,
  completado_at timestamptz not null default now(),
  override_by uuid references public.users(id) on delete set null,
  primary key (item_id, enrollment_id)
);

-- 4) Constancias de participación
create table if not exists public.constancias (
  id uuid primary key default gen_random_uuid(),
  enrollment_id uuid not null unique references public.enrollments(id) on delete restrict,
  folio text not null unique,
  verification_token text not null unique,
  emitida_at timestamptz not null default now(),
  emitida_por uuid references public.users(id) on delete set null,
  revocada_at timestamptz,
  motivo_revocacion text
);

-- Solo las usa el backend (service_role), igual que el resto de tablas.
alter table public.course_sections enable row level security;
alter table public.course_items enable row level security;
alter table public.course_item_progress enable row level security;
alter table public.constancias enable row level security;

commit;

-- REVERSA (borra el contenido y las constancias de capacitación):
--  drop table if exists public.constancias, public.course_item_progress, public.course_items, public.course_sections;
--  alter table public.courses drop constraint if exists courses_tipo_check, drop constraint if exists courses_modalidad_curso_check,
--    drop constraint if exists courses_asistencia_minima_check;
--  alter table public.courses drop column if exists tipo, drop column if exists modalidad_curso,
--    drop column if exists publicado, drop column if exists asistencia_minima;
