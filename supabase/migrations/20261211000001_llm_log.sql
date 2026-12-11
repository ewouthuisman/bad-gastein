-- One row per LLM attempt (Gemini model or OpenRouter), written by edge functions with the service role.
create table public.llm_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null,            -- 'soipie' | 'soipen-comment'
  user_id uuid references public.profiles (id) on delete set null,
  provider text not null,          -- 'gemini' | 'openrouter'
  model text,
  ok boolean not null,
  status int,                      -- HTTP status, null on timeout/network error
  ms int not null,
  finish text,                     -- e.g. STOP, MAX_TOKENS
  error text
);
create index on public.llm_log (created_at desc);

alter table public.llm_log enable row level security;
create policy "admins read llm log" on public.llm_log for select to authenticated using (public.is_admin());
