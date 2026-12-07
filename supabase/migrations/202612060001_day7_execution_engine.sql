-- Day 7: shared execution lifecycle, replayable events and human approvals.
alter table public.workflow_run_steps drop constraint if exists workflow_run_steps_status_check;
alter table public.workflow_run_steps add constraint workflow_run_steps_status_check check (status in ('queued','running','completed','failed','skipped','cancelled'));
alter table public.intelligence_subtasks drop constraint if exists intelligence_subtasks_status_check;
alter table public.intelligence_subtasks add constraint intelligence_subtasks_status_check check (status in ('queued','running','completed','failed','skipped','cancelled'));

create table if not exists public.executions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  execution_type text not null check (execution_type in ('chat','agent','intelligence','workflow','tool')),
  task_id uuid references public.tasks(id) on delete set null,
  agent_execution_id uuid references public.agent_executions(id) on delete set null,
  workflow_run_id uuid references public.workflow_runs(id) on delete set null,
  parent_execution_id uuid references public.executions(id) on delete set null,
  status text not null default 'queued' check (status in ('queued','validating','running','waiting_for_approval','retrying','completed','failed','cancelled','timed_out')),
  request jsonb not null default '{}'::jsonb,
  result jsonb,
  error_message text,
  cancellation_reason text,
  retry_count integer not null default 0 check (retry_count between 0 and 5),
  max_retries integer not null default 1 check (max_retries between 0 and 5),
  timeout_seconds integer not null default 600 check (timeout_seconds between 1 and 3600),
  idempotency_key text,
  started_at timestamptz,
  completed_at timestamptz,
  duration_ms integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,user_id,idempotency_key)
);
create index if not exists idx_executions_workspace_status on public.executions(workspace_id,status,created_at desc);
create index if not exists idx_executions_user_created on public.executions(user_id,created_at desc);
create index if not exists idx_executions_task on public.executions(task_id);
alter table public.executions enable row level security;
drop policy if exists executions_member_read on public.executions;
create policy executions_member_read on public.executions for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists executions_owner_insert on public.executions;
create policy executions_owner_insert on public.executions for insert to authenticated with check (public.is_workspace_member(workspace_id) and user_id=(select auth.uid()));
drop policy if exists executions_owner_update on public.executions;
create policy executions_owner_update on public.executions for update to authenticated using (public.is_workspace_member(workspace_id) and user_id=(select auth.uid())) with check (public.is_workspace_member(workspace_id) and user_id=(select auth.uid()));

create table if not exists public.execution_events (
  id uuid primary key default gen_random_uuid(),
  execution_id uuid not null references public.executions(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  sequence_number bigint generated always as identity,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(execution_id,sequence_number)
);
create index if not exists idx_execution_events_replay on public.execution_events(execution_id,sequence_number);
alter table public.execution_events enable row level security;
drop policy if exists execution_events_member_read on public.execution_events;
create policy execution_events_member_read on public.execution_events for select to authenticated using (public.is_workspace_member(execution_events.workspace_id) and exists(select 1 from public.executions e where e.id=execution_events.execution_id and e.workspace_id=execution_events.workspace_id));
drop policy if exists execution_events_owner_insert on public.execution_events;
create policy execution_events_owner_insert on public.execution_events for insert to authenticated with check (public.is_workspace_member(execution_events.workspace_id) and user_id=(select auth.uid()) and exists(select 1 from public.executions e where e.id=execution_events.execution_id and e.workspace_id=execution_events.workspace_id and e.user_id=(select auth.uid())));

create table if not exists public.execution_approvals (
  id uuid primary key default gen_random_uuid(),
  execution_id uuid not null references public.executions(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  requested_by text not null,
  action text not null,
  description text not null,
  input_summary text not null default '',
  risk_level text not null default 'medium' check (risk_level in ('low','medium','high','critical')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired','cancelled')),
  decision_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  expires_at timestamptz not null default now()+interval '24 hours',
  created_at timestamptz not null default now()
);
create index if not exists idx_execution_approvals_inbox on public.execution_approvals(workspace_id,status,requested_at desc);
alter table public.execution_approvals enable row level security;
drop policy if exists execution_approvals_member_read on public.execution_approvals;
create policy execution_approvals_member_read on public.execution_approvals for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists execution_approvals_owner_insert on public.execution_approvals;
create policy execution_approvals_owner_insert on public.execution_approvals for insert to authenticated with check (public.is_workspace_member(execution_approvals.workspace_id) and user_id=(select auth.uid()) and exists(select 1 from public.executions e where e.id=execution_approvals.execution_id and e.workspace_id=execution_approvals.workspace_id and e.user_id=(select auth.uid())));
drop policy if exists execution_approvals_member_update on public.execution_approvals;
create policy execution_approvals_member_update on public.execution_approvals for update to authenticated using (public.is_workspace_member(execution_approvals.workspace_id) and status='pending') with check (public.is_workspace_member(execution_approvals.workspace_id) and decision_by=(select auth.uid()) and status in ('approved','rejected','expired','cancelled'));

-- Atomic lifecycle transition: only the execution owner may advance their record.
create or replace function public.transition_execution(target_id uuid, next_status text, changes jsonb default '{}'::jsonb)
returns public.executions language plpgsql security invoker set search_path = '' as $$
declare old_row public.executions; new_row public.executions;
begin
  select * into old_row from public.executions where id=target_id for update;
  if old_row.id is null or old_row.user_id <> (select auth.uid()) then raise exception 'Execution unavailable' using errcode='42501'; end if;
  if not (
    (old_row.status='queued' and next_status in ('validating','cancelled','failed')) or
    (old_row.status='validating' and next_status in ('running','waiting_for_approval','failed','cancelled')) or
    (old_row.status='running' and next_status in ('completed','failed','cancelled','timed_out','waiting_for_approval','retrying')) or
    (old_row.status='retrying' and next_status in ('running','failed','cancelled')) or
    (old_row.status='waiting_for_approval' and next_status in ('running','failed','cancelled'))
  ) then raise exception 'Invalid execution state transition' using errcode='22023'; end if;
  update public.executions set status=next_status,
    result=coalesce(changes->'result',result),
    error_message=case when changes ? 'error_message' then changes->>'error_message' else error_message end,
    cancellation_reason=case when changes ? 'cancellation_reason' then changes->>'cancellation_reason' else cancellation_reason end,
    retry_count=case when changes ? 'retry_count' then (changes->>'retry_count')::integer else retry_count end,
    started_at=case when next_status='running' then coalesce(started_at,now()) else started_at end,
    completed_at=case when next_status in ('completed','failed','cancelled','timed_out') then now() else completed_at end,
    duration_ms=case when next_status in ('completed','failed','cancelled','timed_out') and started_at is not null then (extract(epoch from (now()-started_at))*1000)::integer else duration_ms end,
    updated_at=now()
  where id=target_id returning * into new_row;
  return new_row;
end;
$$;
revoke all on function public.transition_execution(uuid,text,jsonb) from public,anon;
grant execute on function public.transition_execution(uuid,text,jsonb) to authenticated;
