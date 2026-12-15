-- Retention, and the end of the trip. See docs/na-de-reis.md.

-- What is only useful for a short while is deleted every night, also during the trip:
-- - locations: the map hides a position after 12 hours; after two days nobody needs to know where someone was.
-- - pings ("Waar ben je?"): only the 5-minute cooldown reads them.
-- - llm_log, client_errors, health_checks: for debugging; a month is plenty. The soipen-prewarm rows stay: that job
--   counts them to know when to give up for good, and they hold no personal data.
create or replace function private.purge_old_data()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.locations where updated_at < now() - interval '2 days';
  delete from public.pings where created_at < now() - interval '7 days';
  delete from public.llm_log where created_at < now() - interval '30 days' and source <> 'soipen-prewarm';
  delete from public.client_errors where created_at < now() - interval '30 days';
  delete from public.health_checks where created_at < now() - interval '30 days';
$$;
revoke execute on function private.purge_old_data() from public;

select cron.schedule('purge-old-data', '23 2 * * *', $$ select private.purge_old_data() $$);

-- After the trip, step 1 (run by hand in the SQL editor): stop every scheduled job of the app. Notifications,
-- reminders, the lift scraper, Soipen commentary and the healthcheck stop; the nightly retention keeps running.
create or replace function private.stop_trip_jobs()
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
declare
  j record;
begin
  for j in select jobname from cron.job where jobname is not null and jobname <> 'purge-old-data' loop
    perform cron.unschedule(j.jobname);
    return next j.jobname;
  end loop;
end;
$$;
revoke execute on function private.stop_trip_jobs() from public;

-- After the trip, step 3 (by hand, after the album export and the backup): delete what says where people were and
-- what they said, and everything kept for debugging. The scoreboard stays: profiles, Crazy 88 (tasks, submissions,
-- photos), drinks, polls and votes, places and the house info. Returns the number of rows deleted per table.
create or replace function private.wipe_trip_data()
returns table (table_name text, deleted bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  n bigint;
begin
  delete from public.locations; get diagnostics n = row_count; table_name := 'locations'; deleted := n; return next;
  delete from public.bar_visits; get diagnostics n = row_count; table_name := 'bar_visits'; deleted := n; return next;
  delete from public.pings; get diagnostics n = row_count; table_name := 'pings'; deleted := n; return next;
  -- chat_messages first: they point at soipie_actions.
  delete from public.chat_messages; get diagnostics n = row_count; table_name := 'chat_messages'; deleted := n; return next;
  delete from public.soipie_actions; get diagnostics n = row_count; table_name := 'soipie_actions'; deleted := n; return next;
  delete from public.reminders; get diagnostics n = row_count; table_name := 'reminders'; deleted := n; return next;
  delete from public.push_subscriptions; get diagnostics n = row_count; table_name := 'push_subscriptions'; deleted := n; return next;
  delete from public.llm_log; get diagnostics n = row_count; table_name := 'llm_log'; deleted := n; return next;
  delete from public.client_errors; get diagnostics n = row_count; table_name := 'client_errors'; deleted := n; return next;
  delete from public.health_checks; get diagnostics n = row_count; table_name := 'health_checks'; deleted := n; return next;
end;
$$;
revoke execute on function private.wipe_trip_data() from public;
