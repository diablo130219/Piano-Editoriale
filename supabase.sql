-- Esegui questo script una volta in Supabase: SQL Editor -> New query -> Run
create table if not exists public.planner_state (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- Blocca l'accesso diretto dal browser: l'app scrive solo tramite il server (service role key)
alter table public.planner_state enable row level security;
