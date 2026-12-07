-- Day 6: workspace memory and private document retrieval.
-- Embeddings are pinned to gemini-embedding-001 at 1536 dimensions. Changing
-- this model/dimension requires re-embedding all rows before switching RPCs.
create extension if not exists vector with schema extensions;

create table if not exists public.memory_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid,
  memory_type text not null check (memory_type in ('episodic','semantic','procedural','project')),
  title text not null check (length(trim(title)) between 1 and 180),
  content text not null check (length(trim(content)) between 1 and 8000),
  embedding extensions.vector(1536),
  embedding_model text not null default 'gemini-embedding-001',
  source_type text not null check (source_type in ('user','conversation','task','document')),
  source_id uuid,
  source_label text,
  importance numeric(4,3) not null default 0.5 check (importance between 0 and 1),
  confidence numeric(4,3) not null default 1 check (confidence between 0 and 1),
  is_approved boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  last_accessed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.memory_items add column if not exists project_id uuid;
alter table public.memory_items add column if not exists title text not null default 'Saved memory';
alter table public.memory_items add column if not exists confidence numeric(4,3) not null default 1 check (confidence between 0 and 1);
alter table public.memory_items add column if not exists is_approved boolean not null default true;
alter table public.memory_items add column if not exists source_label text;
alter table public.memory_items add column if not exists embedding_model text not null default 'gemini-embedding-001';
alter table public.memory_items add column if not exists last_accessed_at timestamptz;
create index if not exists idx_memory_items_workspace_user on public.memory_items(workspace_id,user_id,created_at desc);
create index if not exists idx_memory_items_type on public.memory_items(workspace_id,user_id,memory_type,created_at desc);
create index if not exists idx_memory_items_embedding on public.memory_items using hnsw (embedding extensions.vector_cosine_ops) where embedding is not null;
alter table public.memory_items enable row level security;
drop policy if exists memory_items_member_read on public.memory_items;
create policy memory_items_member_read on public.memory_items for select to authenticated
  using (public.is_workspace_member(workspace_id) and user_id=(select auth.uid()));
drop policy if exists memory_items_owner_write on public.memory_items;
create policy memory_items_owner_write on public.memory_items for all to authenticated
  using (public.is_workspace_member(workspace_id) and user_id=(select auth.uid()))
  with check (public.is_workspace_member(workspace_id) and user_id=(select auth.uid()));

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  filename text not null check (length(filename) between 1 and 240),
  storage_path text not null unique,
  mime_type text not null,
  file_size bigint not null check (file_size between 1 and 52428800),
  processing_status text not null default 'uploaded' check (processing_status in ('uploaded','processing','ready','failed')),
  error_message text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_documents_workspace on public.documents(workspace_id,created_at desc);
create index if not exists idx_documents_status on public.documents(workspace_id,processing_status);
alter table public.documents enable row level security;
drop policy if exists documents_member_read on public.documents;
create policy documents_member_read on public.documents for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists documents_owner_write on public.documents;
create policy documents_owner_write on public.documents for all to authenticated
  using (public.is_workspace_member(workspace_id) and uploaded_by=(select auth.uid()))
  with check (public.is_workspace_member(workspace_id) and uploaded_by=(select auth.uid()));

create table if not exists public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chunk_index integer not null check (chunk_index >= 0),
  content text not null check (length(content) > 0),
  embedding extensions.vector(1536) not null,
  embedding_model text not null default 'gemini-embedding-001',
  token_count integer not null default 0 check (token_count >= 0),
  page_number integer check (page_number is null or page_number > 0),
  section_title text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(document_id,chunk_index)
);
alter table public.document_chunks add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.document_chunks add column if not exists token_count integer not null default 0;
alter table public.document_chunks add column if not exists page_number integer;
alter table public.document_chunks add column if not exists section_title text;
alter table public.document_chunks add column if not exists embedding_model text not null default 'gemini-embedding-001';
update public.document_chunks c set workspace_id=d.workspace_id from public.documents d where c.document_id=d.id and c.workspace_id is null;
create index if not exists idx_document_chunks_workspace on public.document_chunks(workspace_id,document_id,chunk_index);
create index if not exists idx_document_chunks_embedding on public.document_chunks using hnsw (embedding extensions.vector_cosine_ops);
alter table public.document_chunks enable row level security;
drop policy if exists document_chunks_member_read on public.document_chunks;
create policy document_chunks_member_read on public.document_chunks for select to authenticated
  using (public.is_workspace_member(workspace_id) and exists(select 1 from public.documents d where d.id=document_chunks.document_id and d.workspace_id=document_chunks.workspace_id));
drop policy if exists document_chunks_owner_write on public.document_chunks;
create policy document_chunks_owner_write on public.document_chunks for all to authenticated
  using (public.is_workspace_member(workspace_id) and exists(select 1 from public.documents d where d.id=document_chunks.document_id and d.uploaded_by=(select auth.uid())))
  with check (public.is_workspace_member(workspace_id) and exists(select 1 from public.documents d where d.id=document_chunks.document_id and d.workspace_id=document_chunks.workspace_id and d.uploaded_by=(select auth.uid())));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('workspace-documents','workspace-documents',false,12582912,array['application/pdf','text/plain','text/markdown','text/x-markdown'])
on conflict (id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists workspace_documents_member_read on storage.objects;
create policy workspace_documents_member_read on storage.objects for select to authenticated
  using (bucket_id='workspace-documents' and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$' and public.is_workspace_member(((storage.foldername(name))[1])::uuid));
drop policy if exists workspace_documents_member_insert on storage.objects;
create policy workspace_documents_member_insert on storage.objects for insert to authenticated
  with check (bucket_id='workspace-documents' and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$' and public.is_workspace_member(((storage.foldername(name))[1])::uuid));
drop policy if exists workspace_documents_owner_delete on storage.objects;
create policy workspace_documents_owner_delete on storage.objects for delete to authenticated
  using (bucket_id='workspace-documents' and exists(select 1 from public.documents d where d.storage_path=name and d.uploaded_by=(select auth.uid())));

create or replace function public.search_memory_items(
  p_workspace_id uuid,p_query extensions.vector(1536),p_match_count integer default 8,
  p_memory_type text default null,p_project_id uuid default null,p_include_unapproved boolean default false
) returns table(id uuid,memory_type text,title text,content text,source_type text,source_id uuid,source_label text,
  importance numeric,confidence numeric,metadata jsonb,created_at timestamptz,similarity double precision,rank double precision)
language sql stable security invoker set search_path=public,extensions as $$
  select m.id,m.memory_type,m.title,m.content,m.source_type,m.source_id,m.source_label,m.importance,m.confidence,m.metadata,m.created_at,
    (1-(m.embedding OPERATOR(extensions.<=>) p_query))::double precision as similarity,
    ((1-(m.embedding OPERATOR(extensions.<=>) p_query))*0.75 + m.importance*0.15 + greatest(0,1-extract(epoch from (now()-m.updated_at))/(60*60*24*180))*0.10)::double precision as rank
  from public.memory_items m
  where m.workspace_id=p_workspace_id and m.user_id=(select auth.uid()) and (p_include_unapproved or m.is_approved) and m.embedding is not null
    and public.is_workspace_member(m.workspace_id) and (p_memory_type is null or m.memory_type=p_memory_type)
    and (p_project_id is null or m.project_id=p_project_id)
  order by rank desc limit least(greatest(p_match_count,1),30);
$$;
revoke all on function public.search_memory_items(uuid,extensions.vector,integer,text,uuid,boolean) from public,anon;
grant execute on function public.search_memory_items(uuid,extensions.vector,integer,text,uuid,boolean) to authenticated;

create or replace function public.search_document_chunks(
  p_workspace_id uuid,p_query extensions.vector(1536),p_match_count integer default 8,
  p_threshold double precision default 0.35,p_document_id uuid default null
) returns table(chunk_id uuid,document_id uuid,document_name text,chunk_index integer,content text,
  page_number integer,section_title text,metadata jsonb,similarity double precision)
language sql stable security invoker set search_path=public,extensions as $$
  select c.id,d.id,d.filename,c.chunk_index,c.content,c.page_number,c.section_title,c.metadata,
    (1-(c.embedding OPERATOR(extensions.<=>) p_query))::double precision
  from public.document_chunks c join public.documents d on d.id=c.document_id and d.workspace_id=c.workspace_id
  where c.workspace_id=p_workspace_id and public.is_workspace_member(c.workspace_id) and d.processing_status='ready'
    and (p_document_id is null or d.id=p_document_id)
    and (1-(c.embedding OPERATOR(extensions.<=>) p_query)) >= p_threshold
  order by c.embedding OPERATOR(extensions.<=>) p_query
  limit least(greatest(p_match_count,1),30);
$$;
revoke all on function public.search_document_chunks(uuid,extensions.vector,integer,double precision,uuid) from public,anon;
grant execute on function public.search_document_chunks(uuid,extensions.vector,integer,double precision,uuid) to authenticated;
