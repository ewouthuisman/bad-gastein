-- Monitoring: crashes in the app (client_errors) and the daily healthcheck (health_checks), both visible in Beheer.

-- One row per error a phone reports: a tab that crashed (ErrorBoundary) or an uncaught error/rejection.
create table public.client_errors (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid() references public.profiles (id) on delete set null,
  source text not null check (char_length(source) between 1 and 40), -- tab name, 'window' or 'promise'
  message text not null check (char_length(message) between 1 and 500),
  stack text check (char_length(stack) <= 4000),
  url text check (char_length(url) <= 300),
  user_agent text check (char_length(user_agent) <= 300),
  build text check (char_length(build) <= 40)
);
create index on public.client_errors (created_at desc);
alter table public.client_errors enable row level security;
create policy "own errors insert" on public.client_errors for insert to authenticated with check (user_id = auth.uid());
create policy "admins read errors" on public.client_errors for select to authenticated using (public.is_admin());

-- Result of every healthcheck run, written by the healthcheck edge function (service role).
create table public.health_checks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  ok boolean not null,
  results jsonb not null
);
create index on public.health_checks (created_at desc);
alter table public.health_checks enable row level security;
create policy "admins read health" on public.health_checks for select to authenticated using (public.is_admin());

-- What the healthcheck cannot see through the API: server settings, pg_cron runs and pg_net answers.
create or replace function public.health_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  select jsonb_build_object(
    'functions_url', (select value from private.settings where key = 'functions_url'),
    'hook_secret', (select value from private.settings where key = 'hook_secret'),
    'jobs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', j.jobname,
        'active', j.active,
        'last_status', (select d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1),
        'last_run', (select d.start_time from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1),
        'failed_24h', (select count(*) from cron.job_run_details d
                       where d.jobid = j.jobid and d.status = 'failed' and d.start_time > now() - interval '24 hours')
      ))
      from cron.job j
    ), '[]'::jsonb),
    -- pg_net keeps answers for a few hours: how the edge functions answered the database lately.
    'http', coalesce((
      select jsonb_agg(jsonb_build_object('status', s.status, 'count', s.n))
      from (
        select coalesce(r.status_code::text, case when r.timed_out then 'timeout' else 'error' end) as status, count(*) as n
        from net._http_response r
        where r.created > now() - interval '6 hours'
        group by 1
      ) s
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke execute on function public.health_snapshot() from public, anon, authenticated;
grant execute on function public.health_snapshot() to service_role;
