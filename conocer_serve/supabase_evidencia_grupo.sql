-- ============================================================================
--  Evidencia de la evaluación por grupo: fotos, lista de asistencia firmada u
--  otra evidencia que prueba que la evaluación se llevó a cabo y que el
--  evaluador estuvo ahí. La sube solo el evaluador del grupo; la ven él y la
--  administración (Admin). Los candidatos no la ven.
--
--  subido_at   = hora del servidor al recibirla (no editable).
--  tomada_at   = fecha y hora en que la cámara tomó la foto (EXIF), tal como
--                la registró el teléfono; null si el archivo no la trae.
--  Los archivos viven en el bucket privado `evidences`, bajo grupos/<id>/.
--  Idempotente.
-- ============================================================================

create table if not exists public.group_evidences (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups(id) on delete cascade,
  tipo        text not null default 'foto_evaluacion'
              check (tipo in ('foto_evaluacion', 'lista_asistencia', 'otra')),
  descripcion text,
  file_path   text not null,
  file_name   text not null,
  mime_type   text,
  size_bytes  bigint,
  sha256      text,
  tomada_at   timestamp without time zone,
  subido_at   timestamptz not null default now(),
  subido_por  uuid references public.users(id) on delete set null
);

create index if not exists group_evidences_group_idx on public.group_evidences (group_id, subido_at desc);

-- Solo el backend (service_role) la usa.
alter table public.group_evidences enable row level security;

-- Para deshacer:
--  drop table if exists public.group_evidences;
