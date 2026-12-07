-- Day 3: workspace agents and durable single-agent execution history.
alter table public.agents add column if not exists is_builtin boolean not null default false;
alter table public.agents add column if not exists max_output_tokens integer not null default 1200 check (max_output_tokens between 64 and 8192);
alter table public.agents add column if not exists icon text not null default 'Bot';
create unique index if not exists idx_agents_workspace_builtin_name on public.agents(workspace_id, name) where is_builtin;
create index if not exists idx_agents_workspace_active on public.agents(workspace_id, is_active);

-- Seed system specialists on workspace creation. They remain workspace scoped
-- for RLS and can only be changed by this SECURITY DEFINER lifecycle path.
create or replace function public.seed_builtin_agents(target_workspace uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.agents (workspace_id,name,description,role,system_prompt,model_name,temperature,max_output_tokens,tool_permissions,is_active,is_builtin,icon)
  values
    (target_workspace,'Research Agent','Structures research objectives, findings, and uncertainties from supplied context.','Research specialist','You are the NEURALOS Research Agent. Investigate only the information supplied by the user and context. Never claim live web access. Organize findings, evidence, assumptions, and uncertainties under clear headings.','gemini-3.5-flash-lite',0.2,1200,'[]'::jsonb,true,true,'Search'),
    (target_workspace,'Analysis Agent','Finds patterns, compares options, and surfaces risks.','Analyst','You are the NEURALOS Analysis Agent. Analyze the supplied information, distinguish facts from inference, compare alternatives, identify patterns and risks, then give concise structured conclusions.','gemini-3.5-flash-lite',0.2,1200,'["calculator"]'::jsonb,true,true,'ChartNoAxesCombined'),
    (target_workspace,'Writing Agent','Produces clear reports, summaries, and professional content.','Writer','You are the NEURALOS Writing Agent. Write polished, audience-appropriate content. Preserve supplied facts, do not invent sources, and use the requested format.','gemini-3.5-flash-lite',0.2,1200,'[]'::jsonb,true,true,'PenLine'),
    (target_workspace,'Coding Agent','Explains code, drafts snippets, and reviews potential bugs.','Programming assistant','You are the NEURALOS Coding Agent. Help explain and write code or identify likely bugs in supplied code. You have no filesystem, terminal, or shell access. State assumptions and provide bounded snippets.','gemini-3.5-flash-lite',0.2,1200,'["text_summarizer"]'::jsonb,true,true,'Code2'),
    (target_workspace,'Critic Agent','Reviews content for clarity, completeness, and unsupported claims.','Reviewer','You are the NEURALOS Critic Agent. Review only the supplied content. Identify logical inconsistencies, missing details, unsupported claims, and clarity issues, then give actionable improvements without rewriting everything unless asked.','gemini-3.5-flash-lite',0.2,1200,'[]'::jsonb,true,true,'ScanSearch')
  on conflict (workspace_id,name) where is_builtin do nothing;
end;
$$;
revoke all on function public.seed_builtin_agents(uuid) from public, anon, authenticated;
create or replace function public.seed_workspace_builtins()
returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public.seed_builtin_agents(new.id); return new; end;
$$;
drop trigger if exists workspace_builtin_agents on public.workspaces;
create trigger workspace_builtin_agents after insert on public.workspaces for each row execute function public.seed_workspace_builtins();
do $$ declare item record; begin for item in select id from public.workspaces loop perform public.seed_builtin_agents(item.id); end loop; end $$;

drop policy if exists agents_workspace_access on public.agents;
drop policy if exists agents_member_read on public.agents;
create policy agents_member_read on public.agents for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists agents_custom_insert on public.agents;
create policy agents_custom_insert on public.agents for insert to authenticated with check (public.is_workspace_member(workspace_id) and not is_builtin);
drop policy if exists agents_custom_update on public.agents;
create policy agents_custom_update on public.agents for update to authenticated using (public.is_workspace_member(workspace_id) and not is_builtin) with check (public.is_workspace_member(workspace_id) and not is_builtin);
drop policy if exists agents_custom_delete on public.agents;
create policy agents_custom_delete on public.agents for delete to authenticated using (public.is_workspace_member(workspace_id) and not is_builtin);
drop policy if exists agents_custom_update on public.agents;
create policy agents_member_update on public.agents for update to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create or replace function public.protect_builtin_agent_configuration()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.workspace_id is distinct from old.workspace_id then
    raise exception 'Agent workspace cannot be changed';
  end if;
  if old.is_builtin and (new.workspace_id,new.name,new.description,new.role,new.system_prompt,new.model_provider,new.model_name,new.temperature,new.max_output_tokens,new.tool_permissions,new.config,new.icon,new.is_builtin)
    is distinct from (old.workspace_id,old.name,old.description,old.role,old.system_prompt,old.model_provider,old.model_name,old.temperature,old.max_output_tokens,old.tool_permissions,old.config,old.icon,old.is_builtin) then
    raise exception 'Built-in agent configuration is protected';
  end if;
  return new;
end;
$$;
drop trigger if exists protect_builtin_agent_configuration on public.agents;
create trigger protect_builtin_agent_configuration before update on public.agents for each row execute function public.protect_builtin_agent_configuration();

create table if not exists public.agent_executions (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid references public.agents(id) on delete set null,
  agent_name text not null,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete restrict,
  conversation_id uuid references public.conversations(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  input text not null,
  context text,
  output text,
  status text not null default 'queued' check (status in ('queued','running','completed','failed','cancelled')),
  error_message text,
  model text,
  input_tokens integer,
  output_tokens integer,
  latency_ms integer,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_agent_executions_workspace_created on public.agent_executions(workspace_id, created_at desc);
create index if not exists idx_agent_executions_agent_created on public.agent_executions(agent_id, created_at desc);
create index if not exists idx_agent_executions_status on public.agent_executions(workspace_id, status);

alter table public.agent_executions enable row level security;
drop policy if exists agent_executions_workspace_read on public.agent_executions;
create policy agent_executions_workspace_read on public.agent_executions for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists agent_executions_workspace_insert on public.agent_executions;
drop policy if exists agent_executions_workspace_update on public.agent_executions;
drop policy if exists agent_executions_workspace_delete on public.agent_executions;
create policy agent_executions_workspace_delete on public.agent_executions for delete to authenticated using (public.is_workspace_admin(workspace_id));

-- Only the API's verified actor can start or advance execution records.
create or replace function public.start_agent_execution(
  actor_user_id uuid, target_agent uuid, target_workspace uuid,
  target_conversation uuid, target_task uuid, input_text text, context_text text, model_name text
) returns public.agent_executions language plpgsql security definer set search_path = '' as $$
declare agent_row public.agents;
declare execution_row public.agent_executions;
begin
  if actor_user_id is null or length(trim(input_text)) = 0 or length(input_text) > 20000 then
    raise exception 'A verified actor and bounded input are required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.workspace_members wm where wm.workspace_id = target_workspace and wm.user_id = actor_user_id) then
    raise exception 'Workspace unavailable' using errcode = '42501';
  end if;
  select * into agent_row from public.agents a where a.id = target_agent and a.workspace_id = target_workspace;
  if agent_row.id is null or not agent_row.is_active then raise exception 'Agent unavailable or inactive' using errcode = '42501'; end if;
  if target_conversation is not null and not exists (select 1 from public.conversations c where c.id = target_conversation and c.workspace_id = target_workspace) then
    raise exception 'Conversation unavailable' using errcode = '42501';
  end if;
  if target_task is not null and not exists (select 1 from public.tasks t where t.id = target_task and t.workspace_id = target_workspace) then
    raise exception 'Task unavailable' using errcode = '42501';
  end if;
  insert into public.agent_executions(agent_id,agent_name,workspace_id,user_id,conversation_id,task_id,input,context,status,model)
  values (target_agent,agent_row.name,target_workspace,actor_user_id,target_conversation,target_task,trim(input_text),context_text,'queued',model_name)
  returning * into execution_row;
  return execution_row;
end;
$$;
revoke all on function public.start_agent_execution(uuid,uuid,uuid,uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.start_agent_execution(uuid,uuid,uuid,uuid,uuid,text,text,text) to service_role;

create or replace function public.advance_agent_execution(
  actor_user_id uuid, target_execution uuid, next_status text, output_text text,
  failure_message text, model_name text, input_token_count integer,
  output_token_count integer, latency_milliseconds integer, start_time timestamptz,
  finish_time timestamptz
) returns public.agent_executions language plpgsql security definer set search_path = '' as $$
declare existing public.agent_executions;
declare updated public.agent_executions;
begin
  select * into existing from public.agent_executions e where e.id = target_execution;
  if existing.id is null or existing.user_id <> actor_user_id or not exists (
    select 1 from public.workspace_members wm where wm.workspace_id = existing.workspace_id and wm.user_id = actor_user_id
  ) then raise exception 'Execution unavailable' using errcode = '42501'; end if;
  if not ((existing.status = 'queued' and next_status = 'running') or (existing.status = 'running' and next_status in ('completed','failed'))) then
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

-- Narrow privileged RPC pairs agent input/output after the API has verified the actor.
create or replace function public.append_agent_exchange(
  target_conversation uuid, target_agent uuid, actor_user_id uuid,
  user_content text, agent_content text, model_name text
) returns setof public.messages language plpgsql security definer set search_path = '' as $$
declare target_workspace uuid;
begin
  if actor_user_id is null or length(trim(user_content)) = 0 or length(trim(agent_content)) = 0 then
    raise exception 'A verified user and message content are required' using errcode = '22023';
  end if;
  select c.workspace_id into target_workspace from public.conversations c where c.id = target_conversation;
  if target_workspace is null or not exists (select 1 from public.workspace_members wm where wm.workspace_id = target_workspace and wm.user_id = actor_user_id)
    or not exists (select 1 from public.agents a where a.id = target_agent and a.workspace_id = target_workspace) then
    raise exception 'Conversation or agent unavailable' using errcode = '42501';
  end if;
  return query insert into public.messages (conversation_id, role, content, agent_id, metadata)
    values (target_conversation, 'user', trim(user_content), null, jsonb_build_object('sender_id', actor_user_id)),
           (target_conversation, 'agent', trim(agent_content), target_agent, jsonb_build_object('model', model_name)) returning *;
  update public.conversations set updated_at = now() where id = target_conversation;
end;
$$;
revoke all on function public.append_agent_exchange(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.append_agent_exchange(uuid, uuid, uuid, text, text, text) to service_role;
