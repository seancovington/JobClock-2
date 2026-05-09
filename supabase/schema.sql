create table if not exists public.profiles (
  id text primary key,
  name text not null,
  role text not null check (role in ('admin', 'worker')),
  created_at timestamptz not null default now()
);

create table if not exists public.jobs (
  id uuid primary key,
  title text not null,
  client text not null default 'Unassigned',
  description text not null default '',
  pay_rate numeric(10, 2) not null default 0,
  status text not null check (status in ('open', 'assigned', 'active', 'done')),
  assigned_to text references public.profiles(id) on delete set null,
  chief_id text references public.profiles(id) on delete set null,
  opened_at timestamptz not null default now(),
  initiated_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.time_sessions (
  id uuid primary key,
  job_id uuid not null references public.jobs(id) on delete cascade,
  user_id text not null references public.profiles(id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists jobs_status_idx on public.jobs(status);
create index if not exists jobs_assigned_to_idx on public.jobs(assigned_to);
create index if not exists jobs_chief_id_idx on public.jobs(chief_id);
create index if not exists time_sessions_job_id_idx on public.time_sessions(job_id);
create index if not exists time_sessions_user_id_idx on public.time_sessions(user_id);

alter table public.profiles enable row level security;
alter table public.jobs enable row level security;
alter table public.time_sessions enable row level security;

create policy "prototype read profiles" on public.profiles for select using (true);
create policy "prototype write profiles" on public.profiles for insert with check (true);
create policy "prototype update profiles" on public.profiles for update using (true);

create policy "prototype read jobs" on public.jobs for select using (true);
create policy "prototype write jobs" on public.jobs for insert with check (true);
create policy "prototype update jobs" on public.jobs for update using (true);

create policy "prototype read sessions" on public.time_sessions for select using (true);
create policy "prototype write sessions" on public.time_sessions for insert with check (true);
create policy "prototype update sessions" on public.time_sessions for update using (true);
create policy "prototype delete sessions" on public.time_sessions for delete using (true);

insert into public.profiles (id, name, role) values
  ('worker-maya', 'Maya', 'worker'),
  ('worker-eli', 'Eli', 'worker'),
  ('admin-sean', 'Sean', 'admin'),
  ('admin-wife', 'Admin 2', 'admin')
on conflict (id) do update set name = excluded.name, role = excluded.role;

insert into public.jobs (id, title, client, description, pay_rate, status, assigned_to, chief_id, opened_at, initiated_at, closed_at, created_at) values
  ('00000000-0000-4000-8000-000000000001', 'Garage shelving install', 'Home project', 'Measure, mount, level, and clean up the storage wall.', 28, 'open', null, 'admin-sean', now(), null, null, now()),
  ('00000000-0000-4000-8000-000000000002', 'Fence stain prep', 'Backyard', 'Sweep, tape hardware, and set out drop cloths before staining.', 22, 'assigned', 'worker-eli', 'admin-wife', now(), null, null, now())
on conflict (id) do nothing;
