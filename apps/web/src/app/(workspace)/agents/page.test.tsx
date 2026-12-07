import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AgentsPage from "@/app/(workspace)/agents/page";

const mock = vi.hoisted(() => ({
  workspace: { id: "ws-1", name: "Test Space", role: "owner" },
  agentRows: [] as any[], runs: [] as any[],
  api: { agents: vi.fn(), agentOverview: vi.fn(), executions: vi.fn(), conversations: vi.fn(), tasks: vi.fn(), createAgent: vi.fn(), updateAgent: vi.fn(), deleteAgent: vi.fn(), duplicateAgent: vi.fn(), executeAgent: vi.fn() },
}));
vi.mock("@/components/workspace-provider", () => ({ useWorkspace: () => ({ workspace: mock.workspace, loading: false, error: "" }) }));
vi.mock("@/lib/api", () => ({ api: mock.api }));

const stamp = "2026-12-01T10:00:00.000Z";
const custom = { id: "a-1", workspace_id: "ws-1", name: "Writing Agent", description: "Writes reports", role: "Writer", system_prompt: "Write clearly", model: "gemini-3.5-flash-lite", temperature: 0.2, max_output_tokens: 1200, allowed_tools: [], is_active: true, is_builtin: false, icon: "Bot", executions_count: 0, last_executed_at: null, created_at: stamp, updated_at: stamp };
const execution = { id: "e-1", agent_id: "a-1", agent_name: "Writing Agent", workspace_id: "ws-1", user_id: "u-1", conversation_id: null, task_id: null, input: "Draft a summary", output: "A concise summary.", status: "completed", error_message: null, model: "gemini-3.5-flash-lite", input_tokens: 12, output_tokens: 8, latency_ms: 410, started_at: stamp, completed_at: stamp, created_at: stamp };

describe("AgentOS dashboard", () => {
  beforeEach(() => {
    mock.agentRows = [custom]; mock.runs = [];
    mock.api.agents.mockImplementation(async () => mock.agentRows);
    mock.api.agentOverview.mockImplementation(async () => ({ workspace_id: "ws-1", total_agents: mock.agentRows.length, active_agents: mock.agentRows.filter((agent) => agent.is_active).length, inactive_agents: mock.agentRows.filter((agent) => !agent.is_active).length, executing_agents: 0, successful_executions: mock.runs.filter((run) => run.status === "completed").length, failed_executions: mock.runs.filter((run) => run.status === "failed").length, recent_activity: mock.runs.slice(0, 8) }));
    mock.api.executions.mockImplementation(async () => mock.runs);
    mock.api.conversations.mockResolvedValue([]);
    mock.api.tasks.mockResolvedValue([]);
    mock.api.createAgent.mockImplementation(async (_workspace: string, values: any) => { const created = { ...custom, ...values, id: "a-new" }; mock.agentRows = [...mock.agentRows, created]; return created; });
    mock.api.updateAgent.mockImplementation(async (id: string, values: any) => { mock.agentRows = mock.agentRows.map((agent) => agent.id === id ? { ...agent, ...values } : agent); return mock.agentRows.find((agent) => agent.id === id); });
    mock.api.deleteAgent.mockImplementation(async (id: string) => { mock.agentRows = mock.agentRows.filter((agent) => agent.id !== id); });
    mock.api.duplicateAgent.mockResolvedValue({ ...custom, id: "a-copy", name: "Writing Agent Copy", is_active: false });
    mock.api.executeAgent.mockImplementation(async () => { mock.runs = [execution]; return execution; });
  });

  it("shows actual agents and execution counts, creates and edits an agent", async () => {
    render(<AgentsPage/>);
    expect(await screen.findByText("Writing Agent")).toBeInTheDocument();
    expect(screen.getByText("Successful runs").parentElement?.parentElement?.querySelector("div.mt-3")).toHaveTextContent("0");
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }));
    fireEvent.change(screen.getByLabelText("Agent name"), { target: { value: "Research helper" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Researcher" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Finds supplied facts" } });
    fireEvent.change(screen.getByLabelText("System instructions"), { target: { value: "Use only provided sources" } });
    fireEvent.click(screen.getByRole("button", { name: "Save agent" }));
    expect(await screen.findByText("Research helper")).toBeInTheDocument();
    expect(mock.api.createAgent).toHaveBeenCalledWith("ws-1", expect.objectContaining({ name: "Research helper", system_prompt: "Use only provided sources" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Edit agent" })[0]);
    expect(await screen.findByDisplayValue("Writes reports")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("System instructions"), { target: { value: "Write clearly and cite supplied facts" } });
    fireEvent.click(screen.getByRole("button", { name: "Save agent" }));
    await waitFor(() => expect(mock.api.updateAgent).toHaveBeenCalledWith("a-1", expect.objectContaining({ system_prompt: "Write clearly and cite supplied facts" })));
  });

  it("activates, executes, shows history, and deletes a custom agent", async () => {
    render(<AgentsPage/>);
    await screen.findByText("Writing Agent");
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(mock.api.updateAgent).toHaveBeenCalledWith("a-1", { is_active: false }));
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(mock.api.updateAgent).toHaveBeenCalledWith("a-1", { is_active: true }));
    fireEvent.click(screen.getByRole("button", { name: /Details/ }));
    fireEvent.change(screen.getByPlaceholderText(/Describe the bounded task/), { target: { value: "Draft a summary" } });
    fireEvent.click(screen.getByRole("button", { name: "Run agent" }));
    await waitFor(() => expect(mock.api.executeAgent).toHaveBeenCalledWith("a-1", "Draft a summary", null, null, undefined, undefined));
    expect(await screen.findByText("Execution completed and saved to history.")).toBeInTheDocument();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    await waitFor(() => expect(mock.api.deleteAgent).toHaveBeenCalledWith("a-1"));
  });
});
