-- Move off Gemini 2.5 model IDs, which are no longer available to projects
-- without prior usage. Gemini 3 generation does not accept legacy sampling
-- parameters; the API adapter now omits temperature.
alter table public.agents
  alter column model_name set default 'gemini-3.5-flash-lite';

update public.agents
set model_name = 'gemini-3.5-flash-lite'
where model_name in ('gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.8-flash');
