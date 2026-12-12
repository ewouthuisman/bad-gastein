-- Cached Soipen commentary: line templates per mode, reused for anyone in that mode by swapping in the name ({naam}).
-- Only the soipen-comment function (service role) reads and writes it, so RLS is on with no policies.
create table public.soipen_lines (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('ski', 'lunch', 'apres', 'overgave')),
  kind text not null check (kind in ('group', 'person')),
  text text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index on public.soipen_lines (mode, kind);
alter table public.soipen_lines enable row level security;
