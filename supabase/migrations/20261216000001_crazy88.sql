-- Crazy 88: 88 opdrachten (solo en groep), elk met een foto. Wie meedoet aan een goedgekeurde inzending krijgt de
-- punten van de opdracht; daaruit volgt het klassement. Hoe er beoordeeld wordt, kiest een admin in de app
-- (app_config 'crazy88_review'):
--   manual  een admin keurt elke inzending goed of af;
--   ai      (standaard) de edge function crazy88 laat Gemini de foto bekijken: is die overtuigd, dan is hij goedgekeurd,
--           anders blijft hij staan voor een admin (de AI keurt nooit af);
--   trust   meteen goedgekeurd; een admin kan achteraf afkeuren.

create table public.crazy88_tasks (
  id int primary key check (id between 1 and 999),
  title text not null check (char_length(title) between 1 and 200),
  points int not null check (points between 1 and 100),
  kind text not null check (kind in ('solo', 'group')),
  -- Group tasks: how many people (the submitter included) must be on it.
  min_people int not null default 1 check (min_people between 1 and 20),
  check (kind = 'group' or min_people = 1)
);

create table public.crazy88_submissions (
  id uuid primary key default gen_random_uuid(),
  task_id int not null references public.crazy88_tasks (id) on delete cascade,
  submitted_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- Path in the storage bucket crazy88: <submitter id>/<file>.
  photo_path text not null,
  note text check (char_length(note) <= 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note text check (char_length(review_note) <= 300),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  -- What the AI said, also when it left the decision to an admin.
  ai_note text,
  created_at timestamptz not null default now()
);

create table public.crazy88_participants (
  submission_id uuid not null references public.crazy88_submissions (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  primary key (submission_id, user_id)
);

create index on public.crazy88_submissions (task_id);
create index on public.crazy88_submissions (status, created_at);
create index on public.crazy88_participants (user_id);

insert into public.app_config (key, value) values ('crazy88_review', 'ai') on conflict (key) do nothing;

alter table public.crazy88_tasks enable row level security;
alter table public.crazy88_submissions enable row level security;
alter table public.crazy88_participants enable row level security;

create policy "group reads crazy88 tasks" on public.crazy88_tasks for select to authenticated using (true);
create policy "admins edit crazy88 tasks" on public.crazy88_tasks for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Submissions and participants are written by crazy88_submit / crazy88_review only.
create policy "group reads crazy88 submissions" on public.crazy88_submissions for select to authenticated using (true);
create policy "withdraw own unapproved submission" on public.crazy88_submissions for delete to authenticated
  using (public.is_admin() or (submitted_by = auth.uid() and status <> 'approved'));
create policy "group reads crazy88 participants" on public.crazy88_participants for select to authenticated
  using (true);

-- Submit a photo for a task, with everyone who took part (the submitter is always one of them).
create or replace function public.crazy88_submit(p_task int, p_photo text, p_note text, p_people uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  task public.crazy88_tasks;
  people uuid[];
  already text;
  mode text;
  new_id uuid;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  select * into task from public.crazy88_tasks where id = p_task;
  if task.id is null then
    raise exception 'unknown task';
  end if;
  if p_photo is null or split_part(p_photo, '/', 1) <> me::text then
    raise exception 'photo must be in your own folder';
  end if;

  select array_agg(distinct u) into people from unnest(coalesce(p_people, '{}') || me) as u;
  if task.kind = 'solo' and cardinality(people) > 1 then
    raise exception 'solo task is for one person';
  end if;
  if cardinality(people) < task.min_people then
    raise exception 'needs at least % people', task.min_people;
  end if;
  if exists (select 1 from unnest(people) u where not exists (select 1 from public.profiles p where p.id = u)) then
    raise exception 'unknown person';
  end if;

  -- Everyone scores a task once: nobody may be on two submissions of it that still count.
  select string_agg(distinct p.display_name, ', ') into already
  from public.crazy88_participants cp
  join public.crazy88_submissions s on s.id = cp.submission_id
  join public.profiles p on p.id = cp.user_id
  where s.task_id = p_task and s.status <> 'rejected' and cp.user_id = any (people);
  if already is not null then
    raise exception 'already done by %', already;
  end if;

  mode := coalesce((select value from public.app_config where key = 'crazy88_review'), 'manual');
  insert into public.crazy88_submissions (task_id, submitted_by, photo_path, note, status, reviewed_at)
  values (p_task, me, p_photo, nullif(trim(p_note), ''),
          case when mode = 'trust' then 'approved' else 'pending' end,
          case when mode = 'trust' then now() end)
  returning id into new_id;
  insert into public.crazy88_participants (submission_id, user_id) select new_id, unnest(people);
  return new_id;
end;
$$;

-- An admin approves or rejects (or puts back to pending) a submission.
create or replace function public.crazy88_review(p_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'admin only';
  end if;
  if p_status not in ('pending', 'approved', 'rejected') then
    raise exception 'invalid status';
  end if;
  update public.crazy88_submissions
  set status = p_status,
      review_note = nullif(trim(p_note), ''),
      reviewed_by = case when p_status = 'pending' then null else auth.uid() end,
      reviewed_at = case when p_status = 'pending' then null else now() end
  where id = p_id;
end;
$$;

revoke execute on function public.crazy88_submit(int, text, text, uuid[]) from public, anon;
revoke execute on function public.crazy88_review(uuid, text, text) from public, anon;
grant execute on function public.crazy88_submit(int, text, text, uuid[]) to authenticated;
grant execute on function public.crazy88_review(uuid, text, text) to authenticated;

-- A new submission (AI check, a note to the admins) and every change of status (a note to the people on it) go to the
-- edge function crazy88. pg_net sends the request after the transaction commits, so the participants are there.
create or replace function private.on_crazy88_submission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.call_function('crazy88', jsonb_build_object('id', new.id, 'event', 'new'));
  elsif new.status is distinct from old.status then
    perform private.call_function('crazy88', jsonb_build_object('id', new.id, 'event', 'status'));
  end if;
  return new;
end;
$$;

create trigger crazy88_submission_changed
  after insert or update of status on public.crazy88_submissions
  for each row execute function private.on_crazy88_submission();

-- Photos: a private bucket the group can read; everyone uploads into their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('crazy88', 'crazy88', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do nothing;

create policy "group reads crazy88 photos" on storage.objects for select to authenticated
  using (bucket_id = 'crazy88');
create policy "own crazy88 photo upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'crazy88' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own crazy88 photo delete" on storage.objects for delete to authenticated
  using (bucket_id = 'crazy88' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

alter publication supabase_realtime add table
  public.crazy88_submissions, public.crazy88_participants, public.crazy88_tasks;

-- De 88 opdrachten. Admins passen titel en punten aan in de app.
insert into public.crazy88_tasks (id, title, points, kind, min_people) values
  (1, 'Selfie op de top van de Stubnerkogel', 2, 'solo', 1),
  (2, 'Selfie op de hangbrug bij de Stubnerkogel', 2, 'solo', 1),
  (3, 'Selfie bij de waterval midden in Bad Gastein', 1, 'solo', 1),
  (4, 'Ski een hele dag met een gekke hoed of pruik over je helm', 3, 'solo', 1),
  (5, 'Drink een Jägermeister boven de 2.000 meter', 2, 'solo', 1),
  (6, 'Bestel een drankje in het Duits, met je zwaarste Oostenrijkse accent', 2, 'solo', 1),
  (7, 'Ga op de foto met een skileraar', 3, 'solo', 1),
  (8, 'Maak een sneeuwengel in je skikleding', 1, 'solo', 1),
  (9, 'Ski een stuk achteruit op een rustige blauwe piste', 3, 'solo', 1),
  (10, 'Eet in je eentje een hele Kaiserschmarrn op', 2, 'solo', 1),
  (11, 'Ga op de foto met een liftbediende', 2, 'solo', 1),
  (12, 'Selfie met je skibril op in een thermaalbad', 3, 'solo', 1),
  (13, 'Doe alsof je slaapt in de gondel', 1, 'solo', 1),
  (14, 'Ski een hele dag in een skipak van vóór het jaar 2000', 5, 'solo', 1),
  (15, 'Vind een onbekende met precies dezelfde jas als jij en ga samen op de foto', 3, 'solo', 1),
  (16, 'Drink een Almdudler op een terras', 1, 'solo', 1),
  (17, 'Ga op de foto met een hert, gems of steenbok (opgezet mag ook)', 2, 'solo', 1),
  (18, 'Ga op de foto met een pistenbully', 3, 'solo', 1),
  (19, 'Krijg een drankje van het huis van een barman', 5, 'solo', 1),
  (20, 'Leer een Oostenrijker een Nederlands woord', 3, 'solo', 1),
  (21, 'Loop buiten door de sneeuw op slippers met sokken', 1, 'solo', 1),
  (22, 'Bouw in je eentje een sneeuwpop van minstens een meter', 3, 'solo', 1),
  (23, 'Rol door de sneeuw in alleen je zwemkleding', 5, 'solo', 1),
  (24, 'Eet een Germknödel', 1, 'solo', 1),
  (25, 'Doe een handstand in de sneeuw', 3, 'solo', 1),
  (26, 'Ga op de foto met iemand in lederhosen of een dirndl', 3, 'solo', 1),
  (27, 'Loop met je skischoenen aan de verkeerde voeten naar de bar', 2, 'solo', 1),
  (28, 'Fotobom een groepsfoto van onbekenden', 2, 'solo', 1),
  (29, 'Zit in de allereerste gondel van de dag', 5, 'solo', 1),
  (30, 'Ga als een van de laatsten de piste af, met de pistecontrole achter je', 3, 'solo', 1),
  (31, 'Vind een Duits woord dat in het Nederlands grappig klinkt (Ausfahrt telt niet)', 2, 'solo', 1),
  (32, 'Laat je lelijkste skipasfoto zien', 1, 'solo', 1),
  (33, 'Fotografeer de zonsondergang vanaf een berg', 1, 'solo', 1),
  (34, 'Zing een après-ski-hit staand op een bank of tafel', 3, 'solo', 1),
  (35, 'Laat een onbekende je skibril dragen voor een foto', 2, 'solo', 1),
  (36, 'Draag je skihelm tijdens het avondeten', 2, 'solo', 1),
  (37, 'Selfie bij het treinstation van Bad Gastein met een trein erachter', 1, 'solo', 1),
  (38, 'Dans op een tafel in een après-skibar', 3, 'solo', 1),
  (39, 'Drink een Glühwein met je skihandschoenen aan', 1, 'solo', 1),
  (40, 'Selfie met een ijspegel van minstens 30 cm', 2, 'solo', 1),
  (41, 'Ga op de foto met een Nederlander die je niet kent', 2, 'solo', 1),
  (42, 'Ski of board een zwarte piste', 5, 'solo', 1),
  (43, 'Selfie op de top van de Graukogel', 2, 'solo', 1),
  (44, 'Selfie op de Kreuzkogel in Sportgastein, het hoogste punt van het skigebied', 3, 'solo', 1),
  (45, 'Doe een powernap in een ligstoel op de berg', 1, 'solo', 1),
  (46, 'Laat je knalrode hoofd zien na een saunagang (foto buiten de sauna)', 2, 'solo', 1),
  (47, 'Maak een foto van je skischoenen op de bar', 1, 'solo', 1),
  (48, 'Vraag een onbekende om een high five op de piste en leg het vast', 2, 'solo', 1),
  (49, 'Draag een hele avond je skibril op je hoofd', 2, 'solo', 1),
  (50, 'Eet een bord Käsespätzle', 1, 'solo', 1),
  (51, 'De hele groep op één foto op een bergtop', 8, 'group', 8),
  (52, 'Met z''n vieren in één gondel, iedereen met een zonnebril op', 2, 'group', 4),
  (53, 'Schrijf met jullie lichamen de letters BG in de sneeuw', 5, 'group', 4),
  (54, 'Bouw samen een sneeuwpop die groter is dan de langste van jullie', 5, 'group', 3),
  (55, 'Bouw een menselijke piramide in de sneeuw', 8, 'group', 6),
  (56, 'Sneeuwballengevecht met een andere groep', 3, 'group', 3),
  (57, 'Polonaise door een après-skibar', 5, 'group', 5),
  (58, 'Proost met minstens zes man bij een berghut', 3, 'group', 6),
  (59, 'Ski in een strakke rij achter elkaar de piste af', 3, 'group', 4),
  (60, 'Kook samen een avondmaal voor de hele groep', 5, 'group', 3),
  (61, 'Speel een potje flip cup of beerpong in het huis', 2, 'group', 4),
  (62, 'Doe een bekende albumhoes of filmposter na in skikleding', 5, 'group', 3),
  (63, 'Sprongfoto: iedereen tegelijk in de lucht', 3, 'group', 4),
  (64, 'Groepsfoto in badjas bij de spa', 3, 'group', 5),
  (65, 'Ga samen Eisstockschießen', 5, 'group', 4),
  (66, 'Ga sleeën of rodelen in een treintje', 5, 'group', 3),
  (67, 'Zing met minstens vier man een liedje voor een onbekende', 3, 'group', 4),
  (68, 'Groepsfoto met een Oostenrijker in het midden', 2, 'group', 3),
  (69, 'Ski een dag met z''n allen in hetzelfde accessoire (zelfde pet, sjaal of snor)', 5, 'group', 5),
  (70, 'Ruil een middag van jas', 2, 'group', 2),
  (71, 'Bouw een iglo of sneeuwbar', 8, 'group', 3),
  (72, 'Samen in de stoeltjeslift, allebei met een biertje', 2, 'group', 2),
  (73, 'Ruil voor één afdaling van ski''s of snowboard', 3, 'group', 2),
  (74, 'Doe de Abbey Road-foto na op een zebrapad, in skischoenen', 3, 'group', 4),
  (75, 'Haal met z''n vieren de eerste gondel van de dag', 5, 'group', 4),
  (76, 'Lunch met de hele groep aan één tafel in een berghut', 3, 'group', 8),
  (77, 'Houd een skiwedstrijd en maak een podiumfoto (1-2-3)', 3, 'group', 3),
  (78, 'Organiseer een pubquiz in het huis', 3, 'group', 5),
  (79, 'Leg met spullen een Oostenrijkse vlag in de sneeuw (rood-wit-rood)', 3, 'group', 3),
  (80, 'Leg een dramatische val in de sneeuw vast, als filmscène', 2, 'group', 2),
  (81, 'Doe een groepsdansje op de piste', 3, 'group', 4),
  (82, 'De hele groep in pyjama aan het ontbijt', 5, 'group', 8),
  (83, 'Ga samen naar een thermaalbad', 2, 'group', 3),
  (84, 'Bouw een schansje en spring er allebei overheen', 5, 'group', 2),
  (85, 'Groepsfoto waarop iedereen iemand op zijn rug draagt', 3, 'group', 4),
  (86, 'Deel met z''n tweeën een kaasfondue', 2, 'group', 2),
  (87, 'De laatste avond: groepsfoto in jullie chicste outfit', 5, 'group', 8),
  (88, 'Vorm met de hele groep het getal 88', 8, 'group', 8);
