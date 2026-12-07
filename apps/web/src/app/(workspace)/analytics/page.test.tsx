import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AnalyticsPage from "@/app/(workspace)/analytics/page";

const mocked = vi.hoisted(() => ({
  workspace: { id: "workspace-1", name: "Test Space", role: "owner" },
  api: { analytics: vi.fn() },
  download: vi.fn(),
}));
vi.mock("@/components/workspace-provider", () => ({ useWorkspace: () => ({ workspace: mocked.workspace, loading: false }) }));
vi.mock("@/lib/api", () => ({ api: mocked.api, downloadAnalyticsCsv: mocked.download, ApiError: class ApiError extends Error {} }));

const snapshot = {
  workspace_id: "workspace-1", start: "2026-12-01T00:00:00Z", end: "2026-12-08T00:00:00Z",
  overview: { total_executions: 0, successful_executions: 0, failed_executions: 0, timed_out_executions: 0, active_executions: 0, cancelled_executions: 0, retry_attempts: 0, terminal_executions: 0, average_duration_ms: null, conversations: 0, agent_executions: 0, workflow_runs: 0, input_tokens: 0, output_tokens: 0, metered_requests: 0, requests_with_model: 0, successful_workflow_runs: 0, failed_workflow_runs: 0, average_workflow_duration_ms: null, success_rate: null, failure_rate: null, estimated_cost: null, cost_status: "not_configured", token_data_status: "unavailable" },
  executions: { by_type: [], daily: [], retry_attempts: 0 }, agents: [], workflows: { items: [] }, models: [], usage: { daily: [] }, history: [], recent: [],
};

describe("Intelligence Analytics", () => {
  beforeEach(() => {
    mocked.api.analytics.mockResolvedValue(snapshot);
    mocked.download.mockResolvedValue(undefined);
  });

  it("shows explicit empty data, applies range filters, and requests a CSV export", async () => {
    render(<AnalyticsPage/>);
    expect(await screen.findByText("Not configured")).toBeInTheDocument();
    expect(screen.getByText("Unavailable", { exact: true })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "30d" } });
    await waitFor(() => expect(mocked.api.analytics).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(mocked.download).toHaveBeenCalledWith("workspace-1", expect.any(String), expect.any(String), "executions"));
  });
});
