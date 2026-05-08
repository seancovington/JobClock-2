alter table public.jobs
add column if not exists chief_id text references public.profiles(id) on delete set null;

create index if not exists jobs_chief_id_idx on public.jobs(chief_id);

update public.jobs
set chief_id = 'admin-sean'
where chief_id is null
  and exists (
    select 1
    from public.profiles
    where id = 'admin-sean'
      and role = 'admin'
  );
