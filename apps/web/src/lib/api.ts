import type { Agent, AgentExecution, AgentOverview, Conversation, DashboardData, Message, Task, Workspace } from "@neuralos/shared-types";
import { apiUrl } from "@/lib/config";
import { createClient } from "@/lib/supabase/client";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "ApiError";
  }
}

export type WorkflowNode = { id: string; type: "start" | "agent" | "condition" | "end"; position: { x: number; y: number }; config: Record<string, unknown>; label: string };
export type WorkflowEdge = { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };
export type Workflow = { id: string; workspace_id: string; user_id: string; name: string; description: string; graph_data: { nodes: WorkflowNode[]; edges: WorkflowEdge[] }; status: string; version: number; created_at: string; updated_at: string; execution_count: number; last_executed_at: string | null };
export type WorkflowRun = { id: string; workflow_id: string; workspace_id: string; user_id: string; status: string; input_data: Record<string, unknown>; output_data: Record<string, unknown> | null; error_message: string | null; started_at: string | null; completed_at: string | null; duration_ms: number | null; created_at: string };
export type WorkflowStep = { id: string; workflow_run_id: string; node_id: string; node_type: string; status: string; input_data: Record<string, unknown>; output_data: unknown; error_message: string | null; attempt_number: number; duration_ms: number | null };
export type WorkflowOverview = { total_workflows: number; active_workflows: number; draft_workflows: number; completed_runs: number; failed_runs: number; total_runs: number; recent_runs: WorkflowRun[] };
export type IntelligenceSubtask = { id: string; subtask_key: string; description: string; agent_id: string; dependencies: string[]; status: string; error_message: string | null; agent_execution_id: string | null; priority: number; attempt_number: number; started_at: string | null; completed_at: string | null };
export type IntelligenceEvent = { id: string; event_type: string; payload: Record<string, unknown>; created_at: string };
export type IntelligenceMessage = { id: string; message_type: string; content: string; sender_agent_id: string | null; receiver_agent_id: string | null; structured_payload: Record<string, unknown>; correlation_id: string; created_at: string };
export type Memory = { id: string; workspace_id: string; user_id: string; project_id: string | null; memory_type: "episodic" | "semantic" | "procedural" | "project"; title: string; content: string; source_type: string; source_id: string | null; source_label: string | null; importance: number; confidence: number; is_approved: boolean; metadata: Record<string, unknown>; last_accessed_at: string | null; created_at: string; updated_at: string };
export type Document = { id: string; workspace_id: string; uploaded_by: string; filename: string; mime_type: string; file_size: number; processing_status: string; error_message: string | null; metadata: Record<string, unknown>; created_at: string; updated_at: string };
export type DocumentChunk = { id: string; document_id: string; chunk_index: number; content: string; token_count: number; page_number: number | null; section_title: string | null; metadata: Record<string, unknown> };
export type DocumentDetail = { document: Document; chunks: DocumentChunk[] };
export type KnowledgeCitation = { document_id: string; document_name: string; chunk_id: string; page_number: number | null; section_title: string | null; similarity: number };
export type EngineExecution = { id: string; workspace_id: string; user_id: string; execution_type: "chat" | "agent" | "intelligence" | "workflow" | "tool"; task_id: string | null; agent_execution_id: string | null; workflow_run_id: string | null; parent_execution_id?: string | null; status: string; request: Record<string, unknown>; result: Record<string, unknown> | null; error_message: string | null; cancellation_reason: string | null; retry_count: number; max_retries: number; timeout_seconds: number; started_at: string | null; completed_at: string | null; duration_ms: number | null; created_at: string; updated_at: string };
export type EngineEvent = { id: string; execution_id: string; sequence_number: number; event_type: string; payload: Record<string, unknown>; created_at: string };
export type ExecutionApproval = { id: string; execution_id: string; workspace_id: string; requested_by: string; action: string; description: string; input_summary: string; risk_level: "low" | "medium" | "high" | "critical"; status: "pending" | "approved" | "rejected" | "expired" | "cancelled"; requested_at: string; expires_at: string; decided_at: string | null };
export type ExecutionSummary = { workspace_id: string; active: number; queued: number; completed: number; failed: number; total: number; filtered_total: number };
export type AnalyticsAgent = { name: string; agent_id: string | null; executions: number; successful: number; failed: number; terminal_executions: number; average_latency_ms: number | null; input_tokens: number | null; output_tokens: number | null; metered_executions: number };
export type AnalyticsWorkflow = { name: string; workflow_id: string; runs: number; successful: number; failed: number; cancelled: number; average_duration_ms: number | null };
export type AnalyticsModel = { model: string; requests: number; input_tokens: number | null; output_tokens: number | null; metered_requests: number; average_latency_ms: number | null; failed: number };
export type AnalyticsSnapshot = {
  workspace_id: string; start: string; end: string;
  overview: { total_executions: number; successful_executions: number; failed_executions: number; timed_out_executions: number; active_executions: number; cancelled_executions: number; retry_attempts: number; terminal_executions: number; average_duration_ms: number | null; conversations: number; agent_executions: number; workflow_runs: number; input_tokens: number; output_tokens: number; metered_requests: number; requests_with_model: number; successful_workflow_runs: number; failed_workflow_runs: number; average_workflow_duration_ms: number | null; success_rate: number | null; failure_rate: number | null; estimated_cost: number | null; cost_status: "not_configured" | "estimated"; token_data_status: string };
  executions: { by_type: { name: string; count: number }[]; daily: { day: string; count: number; completed: number; failed: number; timed_out: number; cancelled: number }[]; retry_attempts: number };
  agents: AnalyticsAgent[]; workflows: { items: AnalyticsWorkflow[] }; models: AnalyticsModel[];
  usage: { daily: { day: string; input_tokens: number; output_tokens: number }[] };
  history: { id: string; type: string; status: string; created_at: string; duration_ms: number | null; retry_count: number }[];
  recent: { id: string; type: string; status: string; created_at: string; duration_ms: number | null; retry_count: number }[];
};

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const supabase = createClient();
  if (!supabase) throw new ApiError("Configure Supabase to use workspace data.", 503, "supabase_not_configured");
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new ApiError("Sign in to load workspace data.", 401, "authentication_required");

  let response: Response;
  try {
    response = await fetch(`${apiUrl.replace(/\/+$/, "")}/api/v1${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      cache: "no-store",
    });
  } catch {
    throw new ApiError("The NEURALOS API could not be reached. Check that the API is running.", 0, "api_unavailable");
  }

  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null) as unknown;
  if (!response.ok) {
    const detail = typeof data === "object" && data !== null && "detail" in data ? (data as { detail: unknown }).detail : data;
    const errorDetail = typeof detail === "object" && detail !== null ? detail as { code?: string; message?: string } : undefined;
    const message = errorDetail?.message ?? (typeof detail === "string" ? detail : `Request failed (${response.status}).`);
    throw new ApiError(message, response.status, errorDetail?.code ?? "request_failed");
  }
  return data as T;
}

export async function downloadAnalyticsCsv(workspaceId: string, start: string, end: string, dataset: "executions" | "agents" | "models" | "usage") {
  const supabase = createClient();
  if (!supabase) throw new ApiError("Configure Supabase to export workspace data.", 503, "supabase_not_configured");
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new ApiError("Sign in to export workspace data.", 401, "authentication_required");
  const query = new URLSearchParams({ workspace_id: workspaceId, start, end, dataset });
  let response: Response;
  try {
    response = await fetch(`${apiUrl.replace(/\/+$/, "")}/api/v1/analytics/export/csv?${query.toString()}`, {
      headers: { Authorization: `Bearer ${session.access_token}` }, cache: "no-store",
    });
  } catch {
    throw new ApiError("The NEURALOS API could not be reached. Check that the API is running.", 0, "api_unavailable");
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { detail?: { message?: string; code?: string } } | null;
    throw new ApiError(data?.detail?.message ?? `Export failed (${response.status}).`, response.status, data?.detail?.code ?? "request_failed");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = `neuralos-${dataset}.csv`; anchor.click();
  URL.revokeObjectURL(url);
}

export const api = {
  workspaces: () => apiRequest<Workspace[]>("/workspaces"),
  dashboard: (workspaceId: string) => apiRequest<DashboardData>(`/dashboard?workspace_id=${encodeURIComponent(workspaceId)}`),
  conversations: (workspaceId: string) => apiRequest<Conversation[]>(`/conversations?workspace_id=${encodeURIComponent(workspaceId)}`),
  createConversation: (workspaceId: string, title = "New conversation") => apiRequest<Conversation>("/conversations", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, title }) }),
  renameConversation: (id: string, title: string) => apiRequest<Conversation>(`/conversations/${id}`, { method: "PATCH", body: JSON.stringify({ title }) }),
  deleteConversation: (id: string) => apiRequest<void>(`/conversations/${id}`, { method: "DELETE" }),
  messages: (id: string) => apiRequest<Message[]>(`/conversations/${id}/messages?limit=500`),
  sendMessage: (id: string, content: string) => apiRequest<{ user_message: Message; assistant_message: Message }>(`/conversations/${id}/messages`, { method: "POST", body: JSON.stringify({ content }) }),
  tasks: (workspaceId: string) => apiRequest<Task[]>(`/tasks?workspace_id=${encodeURIComponent(workspaceId)}&limit=100`),
  createTask: (workspaceId: string, conversationId: string | null, objective: string) => apiRequest<Task>("/tasks", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, conversation_id: conversationId, objective }) }),
  executeIntelligence: (workspaceId: string, conversationId: string | null, objective: string) => apiRequest<Task>("/intelligence/execute", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, conversation_id: conversationId, objective }) }),
  task: (id: string) => apiRequest<Task>(`/tasks/${id}`),
  intelligencePlan: (id: string) => apiRequest<{ task_id: string; plan: { subtasks?: { subtask_id: string; description: string; assigned_agent_id: string; dependencies: string[]; priority: number }[] } }>(`/intelligence/tasks/${id}/plan`),
  intelligenceAgents: (id: string) => apiRequest<IntelligenceSubtask[]>(`/intelligence/tasks/${id}/agents`),
  intelligenceEvents: (id: string) => apiRequest<IntelligenceEvent[]>(`/intelligence/tasks/${id}/events`),
  intelligenceMessages: (id: string) => apiRequest<IntelligenceMessage[]>(`/intelligence/tasks/${id}/messages`),
  intelligenceResult: (id: string) => apiRequest<{ task_id: string; status: string; result: Record<string, unknown> }>(`/intelligence/tasks/${id}/result`),
  cancelIntelligence: (id: string) => apiRequest<{ task_id: string; status: string }>(`/intelligence/tasks/${id}/cancel`, { method: "POST" }),
  memories: (workspaceId: string, filters: { q?: string; memory_type?: string } = {}) => apiRequest<Memory[]>(`/memory?workspace_id=${encodeURIComponent(workspaceId)}${filters.q ? `&q=${encodeURIComponent(filters.q)}` : ""}${filters.memory_type ? `&memory_type=${encodeURIComponent(filters.memory_type)}` : ""}`),
  createMemory: (values: { workspace_id: string; memory_type: Memory["memory_type"]; title: string; content: string; importance: number }) => apiRequest<Memory>("/memory", { method: "POST", body: JSON.stringify(values) }),
  updateMemory: (id: string, values: Partial<Pick<Memory, "memory_type" | "title" | "content" | "importance" | "is_approved">>) => apiRequest<Memory>(`/memory/${id}`, { method: "PATCH", body: JSON.stringify(values) }),
  deleteMemory: (id: string) => apiRequest<void>(`/memory/${id}`, { method: "DELETE" }),
  extractMemories: (workspaceId: string, sourceType: "conversation" | "task", sourceId: string) => apiRequest<{ created: number; review_required: boolean; memories: Memory[] }>("/memory/extract", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, source_type: sourceType, source_id: sourceId }) }),
  searchMemories: (workspaceId: string, query: string, memory_type?: Memory["memory_type"]) => apiRequest<{ query: string; results: (Memory & { similarity: number; rank: number })[] }>("/memory/search", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, query, memory_type }) }),
  documents: (workspaceId: string) => apiRequest<Document[]>(`/documents?workspace_id=${encodeURIComponent(workspaceId)}`),
  document: (id: string) => apiRequest<DocumentDetail>(`/documents/${id}`),
  uploadDocument: (workspaceId: string, file: File) => { const data = new FormData(); data.set("workspace_id", workspaceId); data.set("file", file); return apiRequest<Document>("/documents", { method: "POST", body: data }); },
  deleteDocument: (id: string) => apiRequest<void>(`/documents/${id}`, { method: "DELETE" }),
  reprocessDocument: (id: string) => apiRequest<Document>(`/documents/${id}/reprocess`, { method: "POST" }),
  searchKnowledge: (workspaceId: string, query: string) => apiRequest<{ query: string; results: (KnowledgeCitation & { content: string; chunk_index: number })[]; citations: KnowledgeCitation[] }>("/knowledge/search", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, query }) }),
  queryKnowledge: (workspaceId: string, query: string) => apiRequest<{ query: string; answer: string; citations: KnowledgeCitation[]; evidence_found: boolean }>("/knowledge/query", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, query }) }),
  agents: (workspaceId: string) => apiRequest<Agent[]>(`/agents?workspace_id=${encodeURIComponent(workspaceId)}`),
  agentOverview: (workspaceId: string) => apiRequest<AgentOverview>(`/agents/overview?workspace_id=${encodeURIComponent(workspaceId)}`),
  agent: (id: string) => apiRequest<Agent>(`/agents/${id}`),
  createAgent: (workspaceId: string, values: Omit<Agent, "id" | "workspace_id" | "is_builtin" | "executions_count" | "last_executed_at" | "created_at" | "updated_at">) => apiRequest<Agent>("/agents", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, ...values }) }),
  updateAgent: (id: string, values: Partial<Agent>) => apiRequest<Agent>(`/agents/${id}`, { method: "PATCH", body: JSON.stringify(values) }),
  deleteAgent: (id: string) => apiRequest<void>(`/agents/${id}`, { method: "DELETE" }),
  duplicateAgent: (id: string) => apiRequest<Agent>(`/agents/${id}/duplicate`, { method: "POST" }),
  executeAgent: (id: string, input: string, conversationId?: string | null, taskId?: string | null, configuration?: Record<string, unknown>, context?: string) => apiRequest<AgentExecution>(`/agents/${id}/execute`, { method: "POST", body: JSON.stringify({ input, conversation_id: conversationId ?? null, task_id: taskId ?? null, configuration, context: context || null }) }),
  agentExecutions: (id: string) => apiRequest<AgentExecution[]>(`/agents/${id}/executions`),
  executions: (workspaceId: string) => apiRequest<AgentExecution[]>(`/executions?workspace_id=${encodeURIComponent(workspaceId)}&limit=500`),
  engineExecutions: (workspaceId: string, status?: string, offset = 0, q = "", sort = "desc") => apiRequest<EngineExecution[]>(`/executions?source=engine&workspace_id=${encodeURIComponent(workspaceId)}&limit=50&offset=${offset}&sort=${sort}${status ? `&status=${encodeURIComponent(status)}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  engineExecutionSummary: (workspaceId: string, status?: string, q = "") => apiRequest<ExecutionSummary>(`/executions/summary?workspace_id=${encodeURIComponent(workspaceId)}${status ? `&status=${encodeURIComponent(status)}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  analytics: (workspaceId: string, start: string, end: string, filters: { execution_type?: string; agent_id?: string; model?: string } = {}) => {
    const params = new URLSearchParams({ workspace_id: workspaceId, start, end });
    Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, value); });
    return apiRequest<AnalyticsSnapshot>(`/analytics/overview?${params.toString()}`);
  },
  createEngineExecution: (values: { workspace_id: string; execution_type: EngineExecution["execution_type"]; objective?: string; input?: string; agent_id?: string; workflow_id?: string; conversation_id?: string; input_data?: Record<string, unknown>; tool_id?: string; tool_input?: Record<string, unknown>; idempotency_key?: string; max_retries?: number; timeout_seconds?: number }) => apiRequest<EngineExecution>("/executions", { method: "POST", body: JSON.stringify(values) }),
  engineExecution: (id: string) => apiRequest<EngineExecution>(`/executions/${id}?source=engine`),
  executionEvents: (id: string, after = 0) => apiRequest<EngineEvent[]>(`/executions/${id}/events?after=${after}`),
  executionSocketTicket: (id: string) => apiRequest<{ ticket: string; expires_in: number }>(`/executions/${id}/websocket-ticket`, { method: "POST" }),
  cancelEngineExecution: (id: string, reason?: string) => apiRequest<EngineExecution>(`/executions/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason: reason ?? "Cancelled by user." }) }),
  retryEngineExecution: (id: string) => apiRequest<EngineExecution>(`/executions/${id}/retry`, { method: "POST" }),
  approvals: (workspaceId: string, status?: string) => apiRequest<ExecutionApproval[]>(`/approvals?workspace_id=${encodeURIComponent(workspaceId)}&limit=200${status ? `&status=${encodeURIComponent(status)}` : ""}`),
  decideApproval: (id: string, decision: "approve" | "reject", reason = "") => apiRequest<ExecutionApproval>(`/approvals/${id}/${decision}`, { method: "POST", body: JSON.stringify({ reason }) }),
  execution: (id: string) => apiRequest<AgentExecution>(`/executions/${id}`),
  workflows: (workspaceId: string) => apiRequest<Workflow[]>(`/workflows?workspace_id=${encodeURIComponent(workspaceId)}`),
  workflowOverview: (workspaceId: string) => apiRequest<WorkflowOverview>(`/workflows/overview?workspace_id=${encodeURIComponent(workspaceId)}`),
  workflow: (id: string) => apiRequest<Workflow>(`/workflows/${id}`),
  createWorkflow: (workspaceId: string, name = "Untitled workflow", graph: Workflow["graph_data"] = { nodes: [], edges: [] }) =>
    apiRequest<Workflow>("/workflows", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, name, graph_data: graph }) }),
  updateWorkflow: (id: string, values: Partial<Pick<Workflow, "name" | "description" | "graph_data" | "status">>) => apiRequest<Workflow>(`/workflows/${id}`, { method: "PATCH", body: JSON.stringify(values) }),
  deleteWorkflow: (id: string) => apiRequest<void>(`/workflows/${id}`, { method: "DELETE" }),
  duplicateWorkflow: (id: string) => apiRequest<Workflow>(`/workflows/${id}/duplicate`, { method: "POST" }),
  validateWorkflow: (id: string) => apiRequest<{ valid: boolean; errors: { message: string; node_id?: string; edge_id?: string }[] }>(`/workflows/${id}/validate`, { method: "POST" }),
  validateWorkflowGraph: (workspaceId: string, graph_data: Workflow["graph_data"]) => apiRequest<{ valid: boolean; errors: { message: string; node_id?: string; edge_id?: string }[] }>("/workflows/validate", { method: "POST", body: JSON.stringify({ workspace_id: workspaceId, graph_data }) }),
  runWorkflow: (id: string, input_data: Record<string, unknown>) => apiRequest<WorkflowRun>(`/workflows/${id}/runs`, { method: "POST", body: JSON.stringify({ input_data }) }),
  workflowRuns: (id: string) => apiRequest<WorkflowRun[]>(`/workflows/${id}/runs`),
  workflowRun: (id: string) => apiRequest<WorkflowRun>(`/workflow-runs/${id}`),
  workflowSteps: (id: string) => apiRequest<WorkflowStep[]>(`/workflow-runs/${id}/steps`),
  retryWorkflow: (id: string) => apiRequest<WorkflowRun>(`/workflow-runs/${id}/retry`, { method: "POST" }),
};
