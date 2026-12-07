# NEURALOS --- Database Schema

**Database:** Supabase PostgreSQL\
**Vector extension:** pgvector\
**Schema version:** Initial MVP\
**Primary tenancy model:** Workspace-scoped data

## 1. Design principles

-   UUID primary keys for application entities.
-   `timestamptz` for timestamps, stored in UTC.
-   Foreign keys with deliberate delete behavior.
-   Workspace ownership for collaborative resources.
-   RLS for all user-facing workspace data.
-   JSONB for flexible configuration and event payloads.
-   Relational columns for fields used in joins, filtering, and
    authorization.
-   Vector dimensions must match the selected embedding model.
-   Secrets must never be stored as plaintext.

The SQL below is a starting migration blueprint. Validate it against the
selected Supabase project and the exact embedding model before applying
it.

## 2. Entity relationship diagram

``` mermaid
erDiagram
    auth_users ||--o| profiles : extends
    profiles ||--o{ workspace_members : joins
    workspaces ||--o{ workspace_members : contains
    workspaces ||--o{ agents : owns
    agents ||--o{ agent_executions : runs
    workspaces ||--o{ conversations : owns
    conversations ||--o{ messages : contains
    workspaces ||--o{ tasks : owns
    tasks ||--o{ task_steps : contains
    agents ||--o{ task_steps : performs
    workspaces ||--o{ workflows : owns
    workflows ||--o{ workflow_runs : executes
    workflow_runs ||--o{ workflow_run_steps : contains
    workspaces ||--o{ memory_items : stores
    workspaces ||--o{ documents : owns
    documents ||--o{ document_chunks : contains
    workspaces ||--o{ tool_connections : configures
    tasks ||--o{ approvals : requires
    workspaces ||--o{ usage_events : records
```

## 3. Table catalogue

  Table                  Purpose
  ---------------------- ----------------------------------------
  `profiles`             User profile extension
  `workspaces`           Tenant/workspace
  `workspace_members`    Workspace membership and roles
  `agents`               Agent definitions and configuration
  `agent_executions`     Single-agent runs, outputs, status, and usage
  `conversations`        Chat sessions
  `messages`             Conversation messages
  `tasks`                Top-level user objectives
  `task_steps`           Agent/tool execution steps
  `workflows`            Saved visual workflow definitions
  `workflow_runs`        Workflow execution instances
  `workflow_run_steps`   Individual workflow node executions
  `memory_items`         Curated persistent memory
  `documents`            Uploaded document metadata
  `document_chunks`      Extracted and embedded document chunks
  `tool_connections`     Workspace integration metadata
  `approvals`            Human approval requests
  `usage_events`         Model and execution usage metrics

## 4. Core SQL migration

The example uses a 1536-dimensional vector column. Change this dimension
if the configured embedding model returns a different size. Do not mix
embedding models with incompatible dimensions in one vector column.

``` sql
create extension if not exists vector;
create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  avatar_url text,
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  owner_id uuid not null references auth.users(id),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member'
    check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

create table public.agents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  description text,
  role text not null,
  system_prompt text not null,
  model_provider text not null default 'gemini',
  model_name text not null,
  temperature numeric(3,2) not null default 0.2,
  tool_permissions jsonb not null default '[]'::jsonb,
  config jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  title text not null default 'New conversation',
  status text not null default 'active'
    check (status in ('active', 'archived')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null
    check (role in ('system', 'user', 'assistant', 'agent', 'tool')),
  content text not null,
  agent_id uuid references public.agents(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  created_by uuid not null references auth.users(id),
  objective text not null,
  plan jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'planning', 'running', 'waiting_approval',
                      'completed', 'failed', 'cancelled')),
  priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high')),
  result jsonb,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.task_steps (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  step_key text not null,
  step_name text not null,
  step_type text not null
    check (step_type in ('agent', 'tool', 'condition', 'synthesis')),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'failed', 'skipped')),
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  error_message text,
  duration_ms integer,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (task_id, step_key)
);

create table public.workflows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  description text,
  definition jsonb not null default '{"nodes":[],"edges":[]}'::jsonb,
  created_by uuid not null references auth.users(id),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'waiting_approval',
                      'completed', 'failed', 'cancelled')),
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.workflow_run_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.workflow_runs(id) on delete cascade,
  node_id text not null,
  node_type text not null,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'failed', 'skipped')),
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  error_message text,
  duration_ms integer,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (run_id, node_id)
);

create table public.memory_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  memory_type text not null
    check (memory_type in ('episodic', 'semantic', 'procedural', 'project')),
  content text not null,
  embedding vector(1536),
  source_type text,
  source_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  importance numeric(4,3) not null default 0.5
    check (importance >= 0 and importance <= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id),
  filename text not null,
  storage_path text not null,
  mime_type text not null,
  file_size bigint not null check (file_size >= 0),
  processing_status text not null default 'uploaded'
    check (processing_status in ('uploaded', 'processing', 'ready', 'failed')),
  error_message text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  chunk_index integer not null,
  content text not null,
  embedding vector(1536),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (document_id, chunk_index)
);

create table public.tool_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  tool_name text not null,
  display_name text not null,
  encrypted_config text,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, tool_name)
);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  requested_by_agent uuid references public.agents(id) on delete set null,
  action_description text not null,
  action_payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  agent_id uuid references public.agents(id) on delete set null,
  model_provider text,
  model_name text,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  duration_ms integer,
  estimated_cost numeric(12,6),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
```

## 5. Indexes

``` sql
create index idx_workspace_members_user
  on public.workspace_members(user_id);

create index idx_agents_workspace
  on public.agents(workspace_id);

create index idx_conversations_workspace_updated
  on public.conversations(workspace_id, updated_at desc);

create index idx_messages_conversation_created
  on public.messages(conversation_id, created_at);

create index idx_tasks_workspace_created
  on public.tasks(workspace_id, created_at desc);

create index idx_tasks_status
  on public.tasks(workspace_id, status);

create index idx_task_steps_task
  on public.task_steps(task_id, created_at);

create index idx_workflows_workspace
  on public.workflows(workspace_id);

create index idx_workflow_runs_workspace
  on public.workflow_runs(workspace_id, created_at desc);

create index idx_memory_workspace_type
  on public.memory_items(workspace_id, memory_type);

create index idx_documents_workspace
  on public.documents(workspace_id, created_at desc);

create index idx_document_chunks_document
  on public.document_chunks(document_id, chunk_index);

create index idx_usage_workspace_created
  on public.usage_events(workspace_id, created_at desc);
```

Add vector indexes after confirming the embedding dimension and expected
dataset size. For example, an HNSW cosine index:

``` sql
create index idx_memory_embedding
  on public.memory_items
  using hnsw (embedding vector_cosine_ops);

create index idx_document_chunk_embedding
  on public.document_chunks
  using hnsw (embedding vector_cosine_ops);
```

## 6. Row Level Security

Enable RLS on all workspace-owned tables:

``` sql
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.agents enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.tasks enable row level security;
alter table public.task_steps enable row level security;
alter table public.workflows enable row level security;
alter table public.workflow_runs enable row level security;
alter table public.workflow_run_steps enable row level security;
alter table public.memory_items enable row level security;
alter table public.documents enable row level security;
alter table public.document_chunks enable row level security;
alter table public.tool_connections enable row level security;
alter table public.approvals enable row level security;
alter table public.usage_events enable row level security;
```

Create reusable membership helpers carefully, avoiding recursive RLS
policy evaluation. A security-definer helper should use a fixed
`search_path`, minimal privileges, and a narrowly scoped membership
check.

Example helper:

``` sql
create or replace function public.is_workspace_member(target_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = target_workspace
      and wm.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_workspace_member(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to authenticated;
```

Example workspace read policy:

``` sql
create policy "members can read workspaces"
on public.workspaces
for select
to authenticated
using (public.is_workspace_member(id));
```

Apply equivalent workspace membership policies to agents, conversations,
tasks, workflows, memories, documents, and usage records. For child
tables, authorize through their parent workspace. Do not blindly copy a
policy that references a workspace column if the child table does not
have that column.

For profiles, users should read and update only their own profile.
Workspace membership and owner/admin role checks must be applied to
insert, update, and delete operations.

The FastAPI service must independently verify workspace membership. RLS
is an additional boundary, not a replacement for API authorization.

Migration `202612010001_day3_agentos.sql` adds protected built-in agent
definitions to every existing workspace and seeds them for new workspaces.
Members can change a built-in agent's active state, while a database trigger
protects its configuration. `agent_executions` stores bounded execution
inputs, context, outputs, model usage, latency, and lifecycle state. RLS scopes
reads and administrative deletes to workspace members; direct inserts and
updates are unavailable. Narrow service-role RPCs recheck the actor's
membership, agent status, workspace scope, and legal state transitions. A
deleted custom agent leaves its execution history intact with a stored agent
name; its nullable foreign key is set to null.

Migration `202612040001_day5_intelligence_engine.sql` adds
`intelligence_subtasks`, `intelligence_messages`, and `intelligence_events`.
These records reference the parent task and workspace, are readable by
workspace members, and restrict writes to the task owner through user-JWT
RLS. The plan and final result remain on the existing `tasks` row; individual
agent executions remain in `agent_executions`. The migration also permits
the existing execution lifecycle RPC to transition a running execution to
cancelled after it verifies the actor and membership. Apply this migration
after Day 4's `202612030001_day4_workflow_studio.sql`.

Migration `202612050001_day6_memory_knowledge.sql` adds the deployed memory,
document, and document-chunk columns and policies, HNSW cosine indexes,
workspace-scoped search RPCs, and the private `workspace-documents` bucket.
Memory search filters on the signed-in user as well as workspace membership;
extracted memories have `is_approved=false` until reviewed. Documents are
readable to workspace members, but storage writes/deletes require workspace
membership and uploader ownership. Both vector columns and RPC signatures are
pinned to `extensions.vector(1536)` for `gemini-embedding-001`; a model or
dimension change needs an explicit re-embedding migration. The four
characters per token count stored for chunks is an approximation for context
packing, not provider billing metadata.

## 7. Suggested additional tables for later

Add only when the corresponding feature is implemented:

-   `task_events`: durable event log for replay.
-   `agent_versions`: prompt/config version history.
-   `memory_feedback`: user corrections to memories.
-   `document_collections`: logical grouping of documents.
-   `workflow_templates`: reusable workflow templates.
-   `voice_sessions`: voice session metadata.
-   `scheduled_tasks`: scheduled execution.
-   `webhook_deliveries`: external event delivery.

## 8. Data lifecycle

-   Deleting a workspace should cascade to workspace-owned records.
-   Deleting a document should cascade to its chunks and remove its
    private storage object.
-   Deleting a conversation should cascade to messages; task retention
    should follow an explicit product policy.
-   Deleting a memory should remove its embedding and content.
-   Tool credentials should be revoked and securely deleted when a
    connection is removed.
-   Usage records may need retention limits; document the policy.
-   Never log raw secrets or provider credentials.

## 9. Migration and validation checklist

-   [ ] Enable required extensions.
-   [ ] Confirm embedding dimensions.
-   [ ] Create tables in dependency order.
-   [ ] Create indexes.
-   [ ] Enable RLS.
-   [ ] Add policies for every table.
-   [ ] Test access as two different users.
-   [ ] Test workspace isolation.
-   [ ] Test parent/child authorization.
-   [ ] Verify storage bucket policies.
-   [ ] Confirm service-role key is backend-only.
-   [ ] Run migrations against a development project before production.

## Day 4 workflow implementation

The concrete Day 4 schema is in
`supabase/migrations/202612030001_day4_workflow_studio.sql`. It uses
`workflows.graph_data` for a React Flow node/edge graph, `user_id` ownership,
draft/active/archived status, and a graph version. `workflow_runs` stores
workspace/user ownership, JSON input/output, status, error, timestamps, and
duration. `workflow_run_steps` stores node status, JSON inputs/outputs,
attempt number, error, timestamps, and duration. Parent/child RLS policies
require workspace membership, and writes require the owning user. This
migration is the executable schema for Day 4; the earlier table definitions
above are the original design blueprint and use older column names.

## Day 7 execution schema

Migration `202612060001_day7_execution_engine.sql` adds:

- `executions`: common type/status, owner/workspace, optional links to the
  existing task, agent run, workflow run, retry parent, timeout, idempotency
  key, result and lifecycle timestamps.
- `execution_events`: workspace-scoped event payloads and monotonically
  assigned sequence numbers for replay.
- `execution_approvals`: requested action, risk, requesting tool/agent,
  decision actor, status, timestamps, and expiry.

All three tables have RLS. State changes use the `transition_execution`
function, which checks `auth.uid()` ownership and validates allowed state
edges while holding the execution row lock. WebSocket access is authorized
before opening, then events are read with the user's JWT. The migration also
adds `cancelled` to workflow step states. Migration order is Days 1 through
7; do not hand-edit production state.

## Day 8 analytics aggregation

Migration `202612080001_day8_analytics.sql` adds the `analytics_snapshot`
`SECURITY INVOKER` RPC. It validates workspace membership in addition to
using RLS and aggregates existing `executions`, `agent_executions`,
`workflow_runs`, `workflows`, and `conversations` records. It does not add a
duplicate usage table. It sums only token counts already reported by the
provider and stored on existing records; task-level model totals are reduced
by their recorded agent-run totals before adding planner/synthesis usage.
Cost stays null until a pricing
source is configured. Raw execution history is returned only for an authorized
CSV export call. Buckets use UTC.
