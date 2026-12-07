import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExecutionControlCenter from "./page";

const mock = vi.hoisted(() => ({ workspace: { id: "ws-1", name: "Test Space", role: "owner" }, executions: [] as any[], approvals: [] as any[], create: vi.fn() }));
vi.mock("@/components/workspace-provider", () => ({ useWorkspace: () => ({ workspace: mock.workspace, loading: false }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => null }));
vi.mock("@/lib/api", () => ({ ApiError: class ApiError extends Error {}, api: {
  engineExecutions: vi.fn(async () => mock.executions), engineExecutionSummary: vi.fn(async () => ({ workspace_id: "ws-1", active: 1, queued: 0, completed: 0, failed: 0, total: mock.executions.length, filtered_total: mock.executions.length })), approvals: vi.fn(async () => mock.approvals), executionEvents: vi.fn(async () => []),
  createEngineExecution: mock.create, cancelEngineExecution: vi.fn(), retryEngineExecution: vi.fn(), decideApproval: vi.fn(),
} }));

describe("Execution Control Center", () => {
  beforeEach(() => {
    mock.executions = [{ id: "e-1", workspace_id: "ws-1", user_id: "u-1", execution_type: "intelligence", task_id: "t-1", agent_execution_id: null, workflow_run_id: null, status: "running", request: {}, result: null, error_message: null, cancellation_reason: null, retry_count: 0, max_retries: 1, timeout_seconds: 600, started_at: new Date().toISOString(), completed_at: null, duration_ms: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }];
    mock.approvals = [];
    mock.create.mockResolvedValue(mock.executions[0]);
  });

  it("shows real execution status and detail, and queues an intelligence task", async () => {
    render(<ExecutionControlCenter/>);
    expect(await screen.findByText("intelligence", { selector: "span" })).toBeTruthy();
    expect(screen.getAllByText("running").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByPlaceholderText("Describe the objective to delegate…"), { target: { value: "Review this proposal" } });
    fireEvent.click(screen.getByRole("button", { name: "Queue execution" }));
    await waitFor(() => expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({ workspace_id: "ws-1", execution_type: "intelligence", objective: "Review this proposal" })));
  });
});
