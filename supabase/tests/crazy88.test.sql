begin;
select plan(20);

create function pg_temp.affected(q text) returns int language plpgsql as $f$
declare n int; begin execute q; get diagnostics n = row_count; return n; end $f$;

-- Fixtures (as postgres) -------------------------------------------------------
update public.app_config set value = 'TESTCODE' where key = 'group_code';
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'anna@test.nl', '{"group_code":"TESTCODE","display_name":"Anna"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'bram@test.nl', '{"group_code":"TESTCODE","display_name":"Bram"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'sjoerd@test.nl', '{"group_code":"TESTCODE","display_name":"Sjoerd"}');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000c3';
-- All 88 tasks are solo; the group rules are tested on two tasks made group here.
update public.crazy88_tasks set kind = 'group', min_people = 4 where id = 52;
update public.crazy88_tasks set kind = 'group', min_people = 2 where id = 86;

select is((select count(*)::int from public.crazy88_tasks), 88, 'there are 88 tasks');
select is((select count(*)::int from public.crazy88_tasks where kind = 'solo' and id not in (52, 86)), 86,
  'every seeded task is solo');
select is((select value from public.app_config where key = 'crazy88_review'), 'ai', 'review is AI by default');

-- As Anna (member) ----------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select throws_ok(
  $$select public.crazy88_submit(1, '00000000-0000-0000-0000-0000000000b2/x.jpg', null, '{}')$$,
  'P0001', 'photo must be in your own folder', 'a photo must be in your own folder');

select throws_ok(
  $$select public.crazy88_submit(1, '00000000-0000-0000-0000-0000000000a1/1.jpg', null,
      '{00000000-0000-0000-0000-0000000000b2}')$$,
  'P0001', 'solo task is for one person', 'a solo task takes nobody else');

select throws_ok(
  $$select public.crazy88_submit(52, '00000000-0000-0000-0000-0000000000a1/52.jpg', null,
      '{00000000-0000-0000-0000-0000000000b2}')$$,
  'P0001', 'needs at least 4 people', 'a group task needs its minimum');

select lives_ok(
  $$select public.crazy88_submit(1, '00000000-0000-0000-0000-0000000000a1/1.jpg', 'Op de top', '{}')$$,
  'member submits a solo task');
select is((select status from public.crazy88_submissions where task_id = 1), 'pending', 'it waits for review');

select throws_ok(
  $$select public.crazy88_submit(1, '00000000-0000-0000-0000-0000000000a1/1b.jpg', null, '{}')$$,
  'P0001', 'already done by Anna', 'nobody does a task twice');

select lives_ok(
  $$select public.crazy88_submit(86, '00000000-0000-0000-0000-0000000000a1/86.jpg', null,
      '{00000000-0000-0000-0000-0000000000b2}')$$,
  'member submits a group task with someone else');
select is(
  (select count(*)::int from public.crazy88_participants cp join public.crazy88_submissions s on s.id = cp.submission_id
    where s.task_id = 86),
  2, 'both people are on it');

select throws_ok(
  $$select public.crazy88_review((select id from public.crazy88_submissions where task_id = 1), 'approved')$$,
  'P0001', 'admin only', 'a member cannot approve');
select is(
  pg_temp.affected($q$update public.crazy88_tasks set points = 99 where id = 1$q$),
  0, 'a member cannot edit tasks');

-- As Bram: he cannot withdraw Anna's submission, and he is already on task 86.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is(
  pg_temp.affected($q$delete from public.crazy88_submissions where task_id = 1$q$),
  0, 'nobody withdraws someone else''s submission');
select throws_ok(
  $$select public.crazy88_submit(86, '00000000-0000-0000-0000-0000000000b2/86.jpg', null,
      '{00000000-0000-0000-0000-0000000000c3}')$$,
  'P0001', 'already done by Bram', 'someone on a group submission cannot do that task again');

-- As Sjoerd (admin) ----------------------------------------------------------------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}';
select lives_ok(
  $$select public.crazy88_review((select id from public.crazy88_submissions where task_id = 1), 'approved')$$,
  'admin approves');
select is(
  (select reviewed_by from public.crazy88_submissions where task_id = 1),
  '00000000-0000-0000-0000-0000000000c3'::uuid, 'the reviewer is recorded');
select is(
  pg_temp.affected($q$update public.app_config set value = 'trust' where key = 'crazy88_review'$q$),
  1, 'admin switches the review mode');

-- In trust mode a submission counts straight away.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select public.crazy88_submit(3, '00000000-0000-0000-0000-0000000000b2/3.jpg', null, '{}');
select is((select status from public.crazy88_submissions where task_id = 3), 'approved', 'trust mode approves at once');

-- Anna withdraws her own pending group submission.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is(
  pg_temp.affected($q$delete from public.crazy88_submissions where task_id = 86$q$),
  1, 'the submitter withdraws a pending submission');

select * from finish();
rollback;
