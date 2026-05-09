drop policy if exists "prototype delete sessions" on public.time_sessions;

create policy "prototype delete sessions"
on public.time_sessions
for delete
using (true);
