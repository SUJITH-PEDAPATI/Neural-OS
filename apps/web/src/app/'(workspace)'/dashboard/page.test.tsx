import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "@/app/(workspace)/dashboard/page";

const mocked = vi.hoisted(() => ({
  push: vi.fn(),
  dashboard: vi.fn(), agentOverview: vi.fn(), analytics: vi.fn(), createConversation: vi.fn(), sendMessage: vi.fn(), createTask: vi.fn(),
  workspace: { id: "workspace-1", name: "Research Space", role: "owner" },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocked.push, replace: vi.fn() }) }));
vi.mock("@/components/workspace-provider", () => ({ useWorkspace: () => ({ workspace: mocked.workspace, loading: false, error: "" }) }));
vi.mock("@/lib/api", () => ({ api: mocked, ApiError: class ApiError extends Error {} }));

const dashboard = {
  workspace_id: "workspace-1", conversation_count: 12, active_task_count: 2, completed_task_count: 5, available_agent_count: 3,
  recent_conversations: [], recent_tasks: [], token_usage: null,
};

describe("Neural Dashboard", () => {
  beforeEach(() => {
    mocked.dashboard.mockResolvedValue(dashboard);
    mocked.agentOverview.mockResolvedValue({ executing_agents: 0, recent_activity: [] });
    mocked.analytics.mockResolvedValue(null);
  });

  it("renders database-backed metrics and real empty states", async () => {
    render(<DashboardPage/>);
    expect(await screen.findByText("12")).toBeInTheDocument();
    expect(screen.getByText("Live workspace data")).toBeInTheDocument();
    expect(screen.getByText("No saved conversations")).toBeInTheDocument();
    expect(screen.getByText("Not collected")).toBeInTheDocument();
    expect(mocked.dashboard).toHaveBeenCalledWith("workspace-1");
  });

  it("shows a recoverable dashboard error", async () => {
    mocked.dashboard.mockRejectedValueOnce(new Error("API unavailable"));
    render(<DashboardPage/>);
    await waitFor(() => expect(screen.getAllByRole("alert").some((element) => element.textContent?.includes("API unavailable"))).toBe(true));
  });

  it("shows the metric skeleton while workspace data is loading", () => {
    mocked.dashboard.mockImplementation(() => new Promise((resolve) => window.setTimeout(() => resolve(dashboard), 50)));
    const { container } = render(<DashboardPage/>);
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
  });
});
