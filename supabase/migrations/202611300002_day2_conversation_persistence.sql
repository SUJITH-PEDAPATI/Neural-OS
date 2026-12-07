-- Day 2: provision a personal workspace for new Auth users and tighten the
-- write boundary around conversation ownership and assistant message records.

create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'display_name', new.raw_user_meta_data ->> 'full_name'))
  on conflict (id) do update set email = excluded.email;

  insert into public.workspaces (name, owner_id)
  values (coalesce(nullif(trim(new.raw_user_meta_data ->> 'workspace_name'), ''), 'Personal Space'), new.id);
  return new;
end;
$$;

create index if not exists idx_tasks_conversation_created on public.tasks(conversation_id, created_at desc);

drop policy if exists conversations_workspace_access on public.conversations;
drop policy if exists conversations_select_member on public.conversations;
drop policy if exists conversations_select_owner on public.conversations;
create policy conversations_select_member on public.conversations
for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists conversations_insert_owner on public.conversations;
create policy conversations_insert_owner on public.conversations
for insert to authenticated with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));
drop policy if exists conversations_update_owner on public.conversations;
create policy conversations_update_owner on public.conversations
for update to authenticated using (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()))
with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));
drop policy if exists conversations_delete_owner on public.conversations;
create policy conversations_delete_owner on public.conversations
for delete to authenticated using (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));

drop policy if exists tasks_workspace_access on public.tasks;
drop policy if exists tasks_select_member on public.tasks;
create policy tasks_select_member on public.tasks
for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists tasks_insert_owner on public.tasks;
create policy tasks_insert_owner on public.tasks
for insert to authenticated with check (public.is_workspace_member(workspace_id) and created_by = (select auth.uid()));
drop policy if exists tasks_update_creator on public.tasks;
create policy tasks_update_creator on public.tasks
for update to authenticated using (public.is_workspace_member(workspace_id) and created_by = (select auth.uid()))
with check (public.is_workspace_member(workspace_id) and created_by = (select auth.uid()));
drop policy if exists tasks_delete_creator on public.tasks;
create policy tasks_delete_creator on public.tasks
for delete to authenticated using (public.is_workspace_member(workspace_id) and created_by = (select auth.uid()));

drop policy if exists messages_conversation_access on public.messages;
drop policy if exists messages_select_workspace on public.messages;
create policy messages_select_workspace on public.messages
for select to authenticated using (
  exists (select 1 from public.conversations c where c.id = conversation_id and public.is_workspace_member(c.workspace_id))
);
drop policy if exists messages_insert_user on public.messages;
create policy messages_insert_user on public.messages
for insert to authenticated with check (
  role = 'user' and exists (
    select 1 from public.conversations c
    where c.id = conversation_id and c.user_id = (select auth.uid())
      and public.is_workspace_member(c.workspace_id)
  )
);

-- This narrow RPC writes a paired user/assistant exchange atomically. Browser
-- callers cannot forge assistant messages through direct table inserts.
drop function if exists public.append_conversation_exchange(uuid, uuid, text, text, text);
drop function if exists public.append_conversation_exchange(uuid, text, text, text);
create or replace function public.append_conversation_exchange(
  target_conversation uuid,
  actor_user_id uuid,
  actor_email text,
  user_content text,
  assistant_content text,
  model_name text
)
returns setof public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_workspace uuid;
  current_title text;
begin
  if actor_user_id is null then
    raise exception 'A verified user is required' using errcode = '42501';
  end if;
  if length(trim(user_content)) = 0 or length(trim(assistant_content)) = 0 then
    raise exception 'Message content is required' using errcode = '22023';
  end if;

  select c.workspace_id, c.title into target_workspace, current_title
  from public.conversations c
  where c.id = target_conversation;
  if target_workspace is null or not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = target_workspace and wm.user_id = actor_user_id
  ) then
    raise exception 'Conversation unavailable' using errcode = '42501';
  end if;

  return query
    insert into public.messages (conversation_id, role, content, metadata)
    values
    (target_conversation, 'user', trim(user_content), jsonb_build_object('sender_id', actor_user_id, 'sender_email', actor_email)),
      (target_conversation, 'assistant', trim(assistant_content), jsonb_build_object('model', model_name))
    returning *;

  update public.conversations
  set updated_at = now(),
      title = case when current_title = 'New conversation'
        then left(coalesce(nullif(split_part(trim(user_content), E'\n', 1), ''), 'New conversation'), 80)
        else current_title end
  where id = target_conversation;
end;
$$;

-- The API calls this with its server-only service key after verifying the
-- user's Supabase session. RLS remains active for every normal query; this
-- narrowly scoped function repeats workspace membership checks.
revoke all on function public.append_conversation_exchange(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.append_conversation_exchange(uuid, uuid, text, text, text, text) to service_role;
