-- Day 5: durable plans, subtasks, structured agent communication and timeline.
create table if not exists public.intelligence_subtasks (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  subtask_key text not null check (length(subtask_key) between 1 and 80),
  description text not null check (length(description) between 1 and 4000),
  agent_id uuid not null references public.agents(id) on delete restrict,
  dependencies jsonb not null default '[]'::jsonb,
  input_requirements text not null default '',
  expected_output text not null default '',
  completion_criteria jsonb not null default '[]'::jsonb,
  priority integer not null default 3 check (priority between 1 and 5),
  status text not null default 'queued' check (status in ('queued','running','completed','failed','skipped')),
  agent_execution_id uuid references public.agent_executions(id) on delete set null,
  error_message text,
  attempt_number integer not null default 0 check (attempt_number between 0 and 4),
  started_at timestamptz,
  completed_at timestamptz,
  duration_ms integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (task_id, subtask_key)
);
create index if not exists idx_intelligence_subtasks_task on public.intelligence_subtasks(task_id, priority, created_at);
create index if not exists idx_intelligence_subtasks_workspace on public.intelligence_subtasks(workspace_id, created_at desc);
create index if not exists idx_intelligence_subtasks_agent_execution on public.intelligence_subtasks(agent_execution_id);
alter table public.intelligence_subtasks enable row level security;
drop policy if exists intelligence_subtasks_member_read on public.intelligence_subtasks;
create policy intelligence_subtasks_member_read on public.intelligence_subtasks for select to authenticated using (public.is_workspace_member(workspace_id) and exists (select 1 from public.tasks t where t.id = intelligence_subtasks.task_id and t.workspace_id = intelligence_subtasks.workspace_id));
drop policy if exists intelligence_subtasks_owner_insert on public.intelligence_subtasks;
create policy intelligence_subtasks_owner_insert on public.intelligence_subtasks for insert to authenticated with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()) and exists (select 1 from public.tasks t where t.id = intelligence_subtasks.task_id and t.workspace_id = intelligence_subtasks.workspace_id and t.created_by = (select auth.uid())) and exists (select 1 from public.agents a where a.id = intelligence_subtasks.agent_id and a.workspace_id = intelligence_subtasks.workspace_id and a.is_active));
drop policy if exists intelligence_subtasks_owner_update on public.intelligence_subtasks;
create policy intelligence_subtasks_owner_update on public.intelligence_subtasks for update to authenticated using (public.is_workspace_member(workspace_id) and user_id = (select auth.uid())) with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));
drop policy if exists intelligence_subtasks_owner_delete on public.intelligence_subtasks;
create policy intelligence_subtasks_owner_delete on public.intelligence_subtasks for delete to authenticated using (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));

create table if not exists public.intelligence_messages (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  sender_agent_id uuid references public.agents(id) on delete set null,
  receiver_agent_id uuid references public.agents(id) on delete set null,
  message_type text not null check (message_type in ('task_assignment','task_started','progress_update','task_completed','task_failed','clarification','review_feedback','delegation_result')),
  content text not null default '' check (length(content) <= 8000),
  structured_payload jsonb not null default '{}'::jsonb,
  correlation_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_intelligence_messages_task on public.intelligence_messages(task_id, created_at);
alter table public.intelligence_messages enable row level security;
drop policy if exists intelligence_messages_member_read on public.intelligence_messages;
create policy intelligence_messages_member_read on public.intelligence_messages for select to authenticated using (public.is_workspace_member(workspace_id) and exists (select 1 from public.tasks t where t.id = intelligence_messages.task_id and t.workspace_id = intelligence_messages.workspace_id));
drop policy if exists intelligence_messages_owner_insert on public.intelligence_messages;
create policy intelligence_messages_owner_insert on public.intelligence_messages for insert to authenticated with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()) and exists (select 1 from public.tasks t where t.id = intelligence_messages.task_id and t.workspace_id = intelligence_messages.workspace_id and t.created_by = (select auth.uid())));

create table if not exists public.intelligence_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_intelligence_events_task on public.intelligence_events(task_id, created_at);
alter table public.intelligence_events enable row level security;
drop policy if exists intelligence_events_member_read on public.intelligence_events;
create policy intelligence_events_member_read on public.intelligence_events for select to authenticated using (public.is_workspace_member(workspace_id) and exists (select 1 from public.tasks t where t.id = intelligence_events.task_id and t.workspace_id = intelligence_events.workspace_id));
drop policy if exists intelligence_events_owner_insert on public.intelligence_events;
create policy intelligence_events_owner_insert on public.intelligence_events for insert to authenticated with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()) and exists (select 1 from public.tasks t where t.id = intelligence_events.task_id and t.workspace_id = intelligence_events.workspace_id and t.created_by = (select auth.uid())));

-- AgentExecutor's existing lifecycle RPC can now durably close in-flight work
-- when a parent intelligence task is cancelled by its verified owner.
create or replace function public.advance_agent_execution(
  actor_user_id uuid, target_execution uuid, next_status text, output_text text,
  failure_message text, model_name text, input_token_count integer,
  output_token_count integer, latency_milliseconds integer, start_time timestamptz,
  finish_time timestamptz
) returns public.agent_executions language plpgsql security definer set search_path = '' as $$
declare
  existing public.agent_executions;
  updated public.agent_executions;
begin
  select * into existing from public.agent_executions e where e.id = target_execution;
  if existing.id is null or existing.user_id <> actor_user_id or not exists (
    select 1 from public.workspace_members wm where wm.workspace_id = existing.workspace_id and wm.user_id = actor_user_id
  ) then raise exception 'Execution unavailable' using errcode = '42501'; end if;
  if not ((existing.status = 'queued' and next_status = 'running') or (existing.status = 'running' and next_status in ('completed','failed','cancelled'))) then
    raise exception 'Invalid execution state transition' using errcode = '22023';
  end if;
  if next_status = 'completed' and (output_text is null or length(trim(output_text)) = 0) then
    raise exception 'Completed executions require a response' using errcode = '22023';
  end if;
  update public.agent_executions set status=next_status, output=output_text, error_message=failure_message,
    model=coalesce(model_name,model), input_tokens=input_token_count, output_tokens=output_token_count,
    latency_ms=latency_milliseconds, started_at=coalesce(start_time,started_at), completed_at=finish_time
  where id=target_execution returning * into updated;
  return updated;
end;
$$;
revoke all on function public.advance_agent_execution(uuid,uuid,text,text,text,text,integer,integer,integer,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.advance_agent_execution(uuid,uuid,text,text,text,text,integer,integer,integer,timestamptz,timestamptz) to service_role;
