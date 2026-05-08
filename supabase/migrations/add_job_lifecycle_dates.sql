alter table public.jobs
add column if not exists opened_at timestamptz not null default now(),
add column if not exists initiated_at timestamptz,
add column if not exists closed_at timestamptz;

update public.jobs
set opened_at = created_at
where opened_at is null;

update public.jobs
set initiated_at = created_at
where initiated_at is null
  and status in ('active', 'done');

update public.jobs
set closed_at = created_at
where closed_at is null
  and status = 'done';
