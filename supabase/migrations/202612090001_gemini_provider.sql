-- Switch server generation and embeddings to Gemini. Existing vector contents
-- were created in OpenAI's embedding space and must not be compared with Gemini
-- query vectors, even though both have 1536 dimensions.

alter table public.agents
  alter column model_provider set default 'gemini',
  alter column model_name set default 'gemini-3.5-flash-lite';

update public.agents
set model_provider = 'gemini', model_name = 'gemini-3.5-flash-lite'
where model_provider = 'openai' or model_name like 'gpt-%';

alter table public.memory_items
  alter column embedding_model set default 'gemini-embedding-001';

alter table public.document_chunks
  alter column embedding_model set default 'gemini-embedding-001';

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
  where m.workspace_id=p_workspace_id and m.user_id=(select auth.uid()) and (p_include_unapproved or m.is_approved)
    and m.embedding is not null and m.embedding_model='gemini-embedding-001'
    and public.is_workspace_member(m.workspace_id) and (p_memory_type is null or m.memory_type=p_memory_type)
    and (p_project_id is null or m.project_id=p_project_id)
  order by rank desc limit least(greatest(p_match_count,1),30);
$$;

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
    and c.embedding_model='gemini-embedding-001' and (p_document_id is null or d.id=p_document_id)
    and (1-(c.embedding OPERATOR(extensions.<=>) p_query)) >= p_threshold
  order by c.embedding OPERATOR(extensions.<=>) p_query
  limit least(greatest(p_match_count,1),30);
$$;
