-- Agentlar Ofisi: server-side task persistence
-- Run this once in Supabase SQL Editor.
create table if not exists public.agent_jobs (
  id uuid primary key,
  message text,
  status text not null check (status in ('running', 'completed', 'failed')),
  progress jsonb,
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.agent_jobs add column if not exists message text;
alter table public.agent_jobs enable row level security;
revoke all on table public.agent_jobs from anon, authenticated;
grant all on table public.agent_jobs to service_role;

create index if not exists agent_jobs_created_at_idx
  on public.agent_jobs (created_at desc);
