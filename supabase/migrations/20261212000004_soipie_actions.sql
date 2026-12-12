-- Soipie as an agent: what it proposes waits here for the person's ✅/❌, and reminders it sets wait for their time.

create table public.soipie_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('poll', 'vote', 'reminder', 'ping', 'drink', 'place')),
  payload jsonb not null,
  summary text not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'cancelled', 'failed', 'expired')),
  result text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index on public.soipie_actions (user_id, created_at);
alter table public.soipie_actions enable row level security;
-- Written only by the soipie edge function (service role); people see their own cards.
create policy "own actions read" on public.soipie_actions for select to authenticated using (user_id = auth.uid());

-- The card belongs to the reply that proposed it.
alter table public.chat_messages add column action_id uuid references public.soipie_actions (id) on delete set null;

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles (id) on delete cascade,
  recipients uuid[], -- null: everyone
  text text not null check (char_length(text) between 1 and 200),
  due_at timestamptz not null,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index reminders_due on public.reminders (due_at) where sent_at is null;
alter table public.reminders enable row level security;
create policy "own reminders read" on public.reminders for select to authenticated
  using (created_by = auth.uid() or recipients is null or auth.uid() = any (recipients));

-- Every minute, but the edge function is only called when a reminder is actually due.
select cron.schedule(
  'send-reminders',
  '* * * * *',
  $$ select private.call_function('send-reminders')
     where exists (select 1 from public.reminders where sent_at is null and due_at <= now()) $$
);
