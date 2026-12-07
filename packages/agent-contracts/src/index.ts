export type AgentRole = "supervisor" | "planner" | "research" | "analysis" | "writing" | "coding" | "critic";
export type AgentStatus = "idle" | "running" | "completed" | "failed" | "disabled";
export type AgentTaskInput = { taskId: string; objective: string; context: Record<string, unknown> };
export type AgentTaskOutput = { summary: string; artifacts: Array<{ name: string; content: string }> };
