-- Day 8 analytics. All aggregation runs in PostgreSQL under the caller JWT;
-- RLS remains active because this is SECURITY INVOKER.
create or replace function public.analytics_snapshot(
  p_workspace_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_execution_type text default null,
  p_agent_id uuid default null,
  p_model text default null,
  p_include_history boolean default false
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if (select auth.uid()) is null or not public.is_workspace_member(p_workspace_id) then
    raise exception 'Workspace unavailable' using errcode='42501';
  end if;
  if p_start is null or p_end is null or p_start >= p_end or p_end - p_start > interval '366 days' then
    raise exception 'Invalid analytics date range' using errcode='22023';
  end if;

  with
  executions as (
    select e.* from public.executions e
    where e.workspace_id=p_workspace_id and e.created_at >= p_start and e.created_at < p_end
      and (p_execution_type is null or e.execution_type=p_execution_type)
      and (p_agent_id is null or exists (select 1 from public.agent_executions linked
        where linked.workspace_id=e.workspace_id and linked.agent_id=p_agent_id
          and (linked.id=e.agent_execution_id or (e.task_id is not null and linked.task_id=e.task_id))))
      and (p_model is null or e.result->>'model'=p_model or exists (select 1 from public.agent_executions linked
        where linked.workspace_id=e.workspace_id and linked.model=p_model
          and (linked.id=e.agent_execution_id or (e.task_id is not null and linked.task_id=e.task_id))))
  ),
  roots as (select * from executions where parent_execution_id is null),
  attempts as (select * from executions where parent_execution_id is not null),
  agent_rows as (
    select ae.* from public.agent_executions ae
    where ae.workspace_id=p_workspace_id and ae.created_at >= p_start and ae.created_at < p_end
      and (p_agent_id is null or ae.agent_id=p_agent_id)
      and (p_model is null or ae.model=p_model)
      and (p_execution_type is null or p_execution_type in ('agent','intelligence','workflow'))
  ),
  intelligence_task_usage as (
    select task_row.id as task_id, model_row.key as model,
      greatest(coalesce(nullif(model_row.value->>'input_tokens','')::integer,0)-coalesce(agent_usage.input_tokens,0),0) as input_tokens,
      greatest(coalesce(nullif(model_row.value->>'output_tokens','')::integer,0)-coalesce(agent_usage.output_tokens,0),0) as output_tokens,
      greatest(coalesce(nullif(model_row.value->>'calls','')::integer,0)-coalesce(agent_usage.calls,0),0) as calls
    from public.tasks task_row
    join roots execution_row on execution_row.task_id=task_row.id and execution_row.execution_type='intelligence'
    cross join lateral jsonb_each(coalesce(task_row.result->'model_usage','{}'::jsonb)) as model_row
    left join lateral (
      select count(*) filter (where agent_run.model=model_row.key) as calls,
        sum(agent_run.input_tokens) filter (where agent_run.model=model_row.key) as input_tokens,
        sum(agent_run.output_tokens) filter (where agent_run.model=model_row.key) as output_tokens
      from public.agent_executions agent_run
      where agent_run.workspace_id=p_workspace_id and agent_run.task_id=task_row.id
    ) agent_usage on true
    where p_agent_id is null and (p_model is null or model_row.key=p_model)
  ),
  workflow_rows as (
    select wr.*, w.name as workflow_name from public.workflow_runs wr
    join public.workflows w on w.id=wr.workflow_id
    where wr.workspace_id=p_workspace_id and wr.created_at >= p_start and wr.created_at < p_end
      and (p_execution_type is null or p_execution_type='workflow')
  ),
  token_rows as (
    select coalesce(ae.model,'Unknown model') as model, ae.agent_name as agent_name,
      ae.agent_id, ae.input_tokens, ae.output_tokens, ae.latency_ms,
      (ae.input_tokens is not null or ae.output_tokens is not null) as available,
      (ae.status='failed') as failed, 1::bigint as request_count,
      case when ae.input_tokens is not null or ae.output_tokens is not null then 1::bigint else 0::bigint end as metered_count
    from agent_rows ae
    union all
    select coalesce(e.result->>'model','Unknown model'), 'Chat', null,
      nullif(e.result->>'input_tokens','')::integer,
      nullif(e.result->>'output_tokens','')::integer,
      null::integer,
      (e.result ? 'input_tokens' or e.result ? 'output_tokens'),
      (e.status in ('failed','timed_out')), 1::bigint,
      case when e.result ? 'input_tokens' or e.result ? 'output_tokens' then 1::bigint else 0::bigint end
    from roots e
    where e.execution_type='chat' and (p_execution_type is null or p_execution_type='chat') and (p_agent_id is null)
      and (p_model is null or e.result->>'model'=p_model)
    union all
    select usage_row.model, 'Planning and synthesis', null::uuid, usage_row.input_tokens,
      usage_row.output_tokens, null::integer,
      (usage_row.input_tokens > 0 or usage_row.output_tokens > 0), false,
      usage_row.calls,
      case when usage_row.input_tokens > 0 or usage_row.output_tokens > 0 then usage_row.calls else 0::bigint end
    from intelligence_task_usage usage_row
    where usage_row.calls > 0
  ),
  daily as (
    select date_trunc('day', e.created_at at time zone 'UTC') as day, count(*) as count,
      count(*) filter (where e.status='completed') as completed,
      count(*) filter (where e.status='failed') as failed,
      count(*) filter (where e.status='timed_out') as timed_out,
      count(*) filter (where e.status='cancelled') as cancelled
    from roots e group by 1
  ),
  by_type as (
    select e.execution_type as name, count(*) as count from roots e group by e.execution_type
  ),
  by_agent as (
    select coalesce(a.name, ae.agent_name) as name, ae.agent_id,
      count(*) as executions,
      count(*) filter (where ae.status='completed') as successful,
      count(*) filter (where ae.status='failed') as failed,
      count(*) filter (where ae.status in ('completed','failed','cancelled')) as terminal_executions,
      round(avg(ae.latency_ms)) as average_latency_ms,
      sum(ae.input_tokens) as input_tokens, sum(ae.output_tokens) as output_tokens,
      count(*) filter (where ae.input_tokens is not null or ae.output_tokens is not null) as metered_executions
    from agent_rows ae left join public.agents a on a.id=ae.agent_id
    group by coalesce(a.name, ae.agent_name), ae.agent_id
  ),
  by_workflow as (
    select workflow_id, workflow_name as name, count(*) as runs,
      count(*) filter (where status='completed') as successful,
      count(*) filter (where status='failed') as failed,
      count(*) filter (where status='cancelled') as cancelled,
      round(avg(duration_ms)) as average_duration_ms
    from workflow_rows group by workflow_id, workflow_name
  ),
  by_model as (
    select model, sum(request_count) as requests,
      sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens,
      sum(metered_count) as metered_requests,
      round(avg(latency_ms)) as average_latency_ms,
      count(*) filter (where failed) as failed
    from token_rows group by model
  ),
  daily_usage as (
    select combined.day,sum(combined.input_tokens) as input_tokens,sum(combined.output_tokens) as output_tokens
    from (
      select date_trunc('day',e.created_at at time zone 'UTC') as day,
        sum(coalesce(nullif(e.result->>'input_tokens','')::integer,0)) as input_tokens,
        sum(coalesce(nullif(e.result->>'output_tokens','')::integer,0)) as output_tokens
      from roots e where e.execution_type='chat' and (p_execution_type is null or p_execution_type='chat')
        and (p_model is null or e.result->>'model'=p_model) and p_agent_id is null group by 1
      union all
      select date_trunc('day',a.created_at at time zone 'UTC'),sum(coalesce(a.input_tokens,0)),sum(coalesce(a.output_tokens,0))
      from agent_rows a group by 1
      union all
      select date_trunc('day',task_row.created_at at time zone 'UTC'),sum(usage_row.input_tokens),sum(usage_row.output_tokens)
      from intelligence_task_usage usage_row join public.tasks task_row on task_row.id=usage_row.task_id
      where usage_row.calls > 0 group by 1
    ) combined group by combined.day
  ),
  terminal as (select * from roots where status in ('completed','failed','cancelled','timed_out')),
  metrics as (
    select (select count(*) from roots) as total_executions,
      (select count(*) from roots where status='completed') as successful_executions,
      (select count(*) from roots where status='failed') as failed_executions,
      (select count(*) from roots where status='timed_out') as timed_out_executions,
      (select count(*) from executions where status in ('queued','validating','running','retrying','waiting_for_approval')) as active_executions,
      (select count(*) from roots where status='cancelled') as cancelled_executions,
      (select count(*) from attempts) as retry_attempts,
      (select count(*) from terminal) as terminal_executions,
      (select round(avg(duration_ms)) from terminal) as average_duration_ms,
      (select count(*) from public.conversations c where c.workspace_id=p_workspace_id and c.created_at >= p_start and c.created_at < p_end) as conversations,
      (select count(*) from agent_rows) as agent_executions,
      (select count(*) from workflow_rows) as workflow_runs,
      coalesce((select sum(input_tokens) from token_rows),0) as input_tokens,
      coalesce((select sum(output_tokens) from token_rows),0) as output_tokens,
      coalesce((select sum(metered_count) from token_rows),0) as metered_requests,
      coalesce((select sum(request_count) from token_rows),0) as requests_with_model,
      (select count(*) from workflow_rows where status='completed') as successful_workflow_runs,
      (select count(*) from workflow_rows where status='failed') as failed_workflow_runs,
      (select round(avg(duration_ms)) from workflow_rows) as average_workflow_duration_ms
  )
  select jsonb_build_object(
    'workspace_id',p_workspace_id,'start',p_start,'end',p_end,
    'overview',(select to_jsonb(m) || jsonb_build_object(
      'success_rate',case when m.terminal_executions=0 then null else round(m.successful_executions::numeric/m.terminal_executions,4) end,
      'failure_rate',case when m.terminal_executions=0 then null else round((m.failed_executions+m.timed_out_executions)::numeric/m.terminal_executions,4) end,
      'estimated_cost',null,'cost_status','not_configured',
      'token_data_status',case when m.metered_requests=0 then 'unavailable' when m.metered_requests < m.requests_with_model then 'partial' else 'available' end
    ) from metrics m),
    'executions',(select jsonb_build_object('by_type',coalesce(jsonb_agg(to_jsonb(t) order by t.count desc),'[]'::jsonb),
      'daily',coalesce((select jsonb_agg(to_jsonb(d) order by d.day) from daily d),'[]'::jsonb),
      'retry_attempts',(select retry_attempts from metrics)) from by_type t),
    'agents',(select coalesce(jsonb_agg(to_jsonb(a) order by a.executions desc),'[]'::jsonb) from by_agent a),
    'workflows',(select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(w) order by w.runs desc),'[]'::jsonb)) from by_workflow w),
    'models',(select coalesce(jsonb_agg(to_jsonb(m) order by m.requests desc),'[]'::jsonb) from by_model m),
    'usage',(select jsonb_build_object('daily',coalesce(jsonb_agg(to_jsonb(u) order by u.day),'[]'::jsonb)) from daily_usage u),
    'trends',jsonb_build_object(
      'executions',(select coalesce(jsonb_agg(to_jsonb(d) order by d.day),'[]'::jsonb) from daily d),
      'usage',(select coalesce(jsonb_agg(to_jsonb(u) order by u.day),'[]'::jsonb) from daily_usage u)),
    'history',case when p_include_history then (select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'type',e.execution_type,'status',e.status,'created_at',e.created_at,'duration_ms',e.duration_ms,'retry_count',e.retry_count) order by e.created_at desc),'[]'::jsonb) from roots e) else '[]'::jsonb end,
    'recent',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'type',e.execution_type,'status',e.status,'created_at',e.created_at,'duration_ms',e.duration_ms,'retry_count',e.retry_count) order by e.created_at desc),'[]'::jsonb)
      from (select * from roots order by created_at desc limit 20) e)
  ) into result;
  return result;
end;
$$;

revoke all on function public.analytics_snapshot(uuid,timestamptz,timestamptz,text,uuid,text,boolean) from public,anon;
grant execute on function public.analytics_snapshot(uuid,timestamptz,timestamptz,text,uuid,text,boolean) to authenticated;
