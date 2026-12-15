begin;
select plan(14);

-- Fixtures (as postgres) -------------------------------------------------------
update public.app_config set value = 'TESTCODE' where key = 'group_code';
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'anna@test.nl', '{"group_code":"TESTCODE","display_name":"Anna"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'bram@test.nl', '{"group_code":"TESTCODE","display_name":"Bram"}');

insert into public.locations (user_id, lat, lng, updated_at) values
  ('00000000-0000-0000-0000-0000000000a1', 47.1, 13.1, now() - interval '3 days'),
  ('00000000-0000-0000-0000-0000000000b2', 47.1, 13.1, now() - interval '1 hour');
insert into public.llm_log (source, provider, ok, ms, created_at) values
  ('soipie', 'gemini', true, 100, now() - interval '40 days'),
  ('soipie', 'gemini', true, 100, now() - interval '1 day'),
  ('soipen-prewarm', 'gemini', false, 100, now() - interval '40 days');
insert into public.client_errors (source, message, created_at) values
  ('kaart', 'oud', now() - interval '40 days'),
  ('kaart', 'nieuw', now());
insert into public.chat_messages (user_id, role, content) values
  ('00000000-0000-0000-0000-0000000000a1', 'user', 'Waar is de après?');
insert into public.drinks (user_id, kind) values ('00000000-0000-0000-0000-0000000000a1', 'beer_05');

-- Nightly retention ------------------------------------------------------------
select isnt_empty($$select 1 from cron.job where jobname = 'purge-old-data'$$, 'the retention runs every night');
select lives_ok($$select private.purge_old_data()$$, 'the retention runs');
select is((select count(*)::int from public.locations), 1, 'a position older than two days is gone');
select is((select count(*)::int from public.llm_log where source = 'soipie'), 1, 'LLM log older than 30 days is gone');
select is((select count(*)::int from public.llm_log where source = 'soipen-prewarm'), 1,
  'the prewarm rows stay: the job counts them to stop for good');
select is((select count(*)::int from public.client_errors), 1, 'error reports older than 30 days are gone');
select is((select count(*)::int from public.chat_messages), 1, 'the chat stays during the trip');

-- Nobody in the app can run these --------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok($$select private.wipe_trip_data()$$, '42501', null, 'a member cannot wipe');
reset role;

-- After the trip ---------------------------------------------------------------------
select ok((select count(*) from private.stop_trip_jobs()) >= 5, 'stop_trip_jobs unschedules the app''s jobs');
select is((select array_agg(jobname)::text from cron.job), '{purge-old-data}', 'only the retention is left');

select set_eq($$select table_name from private.wipe_trip_data() where deleted > 0$$,
  array['locations', 'chat_messages', 'llm_log', 'client_errors'], 'the wipe reports what it deleted');
select is((select count(*)::int from public.locations) + (select count(*)::int from public.chat_messages)
  + (select count(*)::int from public.llm_log) + (select count(*)::int from public.client_errors), 0,
  'locations, chats, LLM log and error reports are gone');
select is((select count(*)::int from public.drinks), 1, 'the drinks stay');
select is((select count(*)::int from public.profiles), 2, 'the profiles stay');

select * from finish();
rollback;
