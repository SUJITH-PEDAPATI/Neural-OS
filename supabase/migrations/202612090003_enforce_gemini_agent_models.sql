-- Ensure every persisted agent has a Gemini provider and a supported Gemini
-- model. Keep agents already configured with either supported model.
alter table public.agents
  alter column model_provider set default 'gemini',
  alter column model_name set default 'gemini-3.5-flash-lite';

update public.agents
set model_provider = 'gemini',
    model_name = case
      when model_name = 'gemini-3.8-flash' then 'gemini-3.8-flash'
      else 'gemini-3.5-flash-lite'
    end
where model_provider is distinct from 'gemini'
   or model_name not in ('gemini-3.5-flash-lite', 'gemini-3.8-flash');
