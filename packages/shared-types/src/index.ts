export type TaskStatus = "queued" | "planning" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";
export type HealthResponse = { status: "healthy"; service: "neuralos-api" };

export type Workspace = { id: string; name: string; role: string };
export type Conversation = {
  id: string; workspace_id: string; user_id: string; title: string; status: "active" | "archived";
  metadata: Record<string, unknown>; created_at: string; updated_at: string;
};
export type Message = {
  id: string; conversation_id: string; role: "user" | "assistant" | "system" | "agent" | "tool"; agent_id?: string | null;
  content: string; metadata: Record<string, unknown>; created_at: string;
};
export type Task = {
  id: string; workspace_id: string; conversation_id: string | null; created_by: string;
  objective: string; plan: Record<string, unknown>; status: TaskStatus; priority: "low" | "normal" | "high";
  result: Record<string, unknown> | null; error_message: string | null; started_at: string | null;
  completed_at: string | null; created_at: string; updated_at: string;
};
export type DashboardData = {
  workspace_id: string; conversation_count: number; active_task_count: number;
  completed_task_count: number; available_agent_count: number;
  recent_conversations: Conversation[]; recent_tasks: Task[]; token_usage: number | null;
};

export type Agent = {
  id: string; workspace_id: string; name: string; description: string; role: string; system_prompt: string;
  model: string; temperature: number; max_output_tokens: number; allowed_tools: string[]; is_active: boolean;
  is_builtin: boolean; icon: string; executions_count: number; last_executed_at: string | null;
  created_at: string; updated_at: string;
};
export type AgentExecution = {
  id: string; agent_id: string | null; agent_name: string; workspace_id: string; user_id: string; conversation_id: string | null;
  task_id: string | null; input: string; context: string | null; output: string | null; status: "queued" | "running" | "completed" | "failed" | "cancelled";
  error_message: string | null; model: string | null; input_tokens: number | null; output_tokens: number | null;
  latency_ms: number | null; started_at: string | null; completed_at: string | null; created_at: string;
};
export type AgentOverview = {
  workspace_id: string; total_agents: number; active_agents: number; inactive_agents: number; executing_agents: number;
  successful_executions: number; failed_executions: number; recent_activity: AgentExecution[];
};
