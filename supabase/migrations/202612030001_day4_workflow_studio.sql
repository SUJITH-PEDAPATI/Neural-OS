-- Day 4: workspace scoped sequential workflows and durable run history.
create table if not exists public.workflows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  description text not null default '' check (length(description) <= 1000),
  graph_data jsonb not null default '{"nodes":[],"edges":[]}'::jsonb,
  status text not null default 'draft' check (status in ('draft','active','archived')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_workflows_workspace_updated on public.workflows(workspace_id, updated_at desc);
create or replace function public.bump_workflow_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.graph_data is distinct from old.graph_data then new.version := old.version + 1; end if;
  return new;
end;
$$;
drop trigger if exists workflow_version_bump on public.workflows;
create trigger workflow_version_bump before update on public.workflows for each row execute function public.bump_workflow_version();
alter table public.workflows enable row level security;
drop policy if exists workflows_member_read on public.workflows;
create policy workflows_member_read on public.workflows for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists workflows_owner_insert on public.workflows;
create policy workflows_owner_insert on public.workflows for insert to authenticated with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));
drop policy if exists workflows_owner_update on public.workflows;
create policy workflows_owner_update on public.workflows for update to authenticated using (public.is_workspace_member(workspace_id) and user_id = (select auth.uid())) with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));
drop policy if exists workflows_owner_delete on public.workflows;
create policy workflows_owner_delete on public.workflows for delete to authenticated using (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));

create table if not exists public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','running','completed','failed','cancelled')),
  input_data jsonb not null default '{}'::jsonb,
  output_data jsonb,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  duration_ms integer,
  created_at timestamptz not null default now()
);
create index if not exists idx_workflow_runs_workspace_created on public.workflow_runs(workspace_id, created_at desc);
create index if not exists idx_workflow_runs_workflow_created on public.workflow_runs(workflow_id, created_at desc);
alter table public.workflow_runs enable row level security;
drop policy if exists workflow_runs_member_read on public.workflow_runs;
create policy workflow_runs_member_read on public.workflow_runs for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists workflow_runs_owner_insert on public.workflow_runs;
create policy workflow_runs_owner_insert on public.workflow_runs for insert to authenticated with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()) and exists (select 1 from public.workflows w where w.id = workflow_id and w.workspace_id = workflow_runs.workspace_id and w.user_id = (select auth.uid())));
drop policy if exists workflow_runs_owner_update on public.workflow_runs;
create policy workflow_runs_owner_update on public.workflow_runs for update to authenticated using (public.is_workspace_member(workspace_id) and user_id = (select auth.uid())) with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));
drop policy if exists workflow_runs_owner_delete on public.workflow_runs;
create policy workflow_runs_owner_delete on public.workflow_runs for delete to authenticated using (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));

create table if not exists public.workflow_run_steps (
  id uuid primary key default gen_random_uuid(),
  workflow_run_id uuid not null references public.workflow_runs(id) on delete cascade,
  node_id text not null,
  node_type text not null check (node_type in ('start','agent','condition','end')),
  status text not null check (status in ('queued','running','completed','failed','skipped')),
  input_data jsonb not null default '{}'::jsonb,
  output_data jsonb,
  error_message text,
  attempt_number integer not null default 1 check (attempt_number between 1 and 3),
  started_at timestamptz,
  completed_at timestamptz,
  duration_ms integer,
  created_at timestamptz not null default now(),
  unique (workflow_run_id,node_id,attempt_number)
);
create index if not exists idx_workflow_run_steps_run_created on public.workflow_run_steps(workflow_run_id, created_at);
alter table public.workflow_run_steps enable row level security;
drop policy if exists workflow_steps_member_read on public.workflow_run_steps;
create policy workflow_steps_member_read on public.workflow_run_steps for select to authenticated using (exists (select 1 from public.workflow_runs r where r.id = workflow_run_id and public.is_workspace_member(r.workspace_id)));
drop policy if exists workflow_steps_owner_insert on public.workflow_run_steps;
create policy workflow_steps_owner_insert on public.workflow_run_steps for insert to authenticated with check (exists (select 1 from public.workflow_runs r where r.id = workflow_run_id and r.user_id = (select auth.uid()) and public.is_workspace_member(r.workspace_id)));
drop policy if exists workflow_steps_owner_update on public.workflow_run_steps;
create policy workflow_steps_owner_update on public.workflow_run_steps for update to authenticated using (exists (select 1 from public.workflow_runs r where r.id = workflow_run_id and r.user_id = (select auth.uid()) and public.is_workspace_member(r.workspace_id))) with check (exists (select 1 from public.workflow_runs r where r.id = workflow_run_id and r.user_id = (select auth.uid()) and public.is_workspace_member(r.workspace_id)));
