import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationWorkspace } from "@/components/conversation-workspace";

const mocked = vi.hoisted(() => ({
  replace: vi.fn(),
  api: {
    conversations: vi.fn(), createConversation: vi.fn(), renameConversation: vi.fn(), deleteConversation: vi.fn(),
    messages: vi.fn(), sendMessage: vi.fn(), tasks: vi.fn(), createTask: vi.fn(), executeIntelligence: vi.fn(), agents: vi.fn(),
  },
  workspace: { id: "workspace-1", name: "Research Space", role: "owner" },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocked.replace, push: vi.fn() }) }));
vi.mock("@/components/workspace-provider", () => ({ useWorkspace: () => ({ workspace: mocked.workspace, loading: false, error: "" }) }));
vi.mock("@/lib/api", () => ({ api: mocked.api, ApiError: class ApiError extends Error {} }));

const conversation = {
  id: "conversation-1", workspace_id: "workspace-1", user_id: "user-1", title: "Project notes", status: "active" as const,
  metadata: {}, created_at: "2026-11-30T08:00:00Z", updated_at: "2026-11-30T08:10:00Z",
};
const secondConversation = { ...conversation, id: "conversation-2", title: "Second conversation" };
const userMessage = { id: "message-1", conversation_id: conversation.id, role: "user" as const, content: "Review the project plan", metadata: {}, created_at: "2026-11-30T08:01:00Z" };
const assistantMessage = { id: "message-2", conversation_id: conversation.id, role: "assistant" as const, content: "I reviewed the plan.\n\n- First objective", metadata: { model: "gemini-3.5-flash-lite" }, created_at: "2026-11-30T08:02:00Z" };
const queuedTask = {
  id: "task-1", workspace_id: "workspace-1", conversation_id: conversation.id, created_by: "user-1", objective: "Review the project plan",
  plan: {}, status: "queued" as const, priority: "normal" as const, result: null, error_message: null,
  started_at: null, completed_at: null, created_at: "2026-11-30T08:03:00Z", updated_at: "2026-11-30T08:03:00Z",
};

describe("ConversationWorkspace", () => {
  beforeEach(() => {
    mocked.api.conversations.mockResolvedValue([conversation, secondConversation]);
    mocked.api.tasks.mockResolvedValue([]);
    mocked.api.agents.mockResolvedValue([]);
    mocked.api.messages.mockImplementation((id: string) => Promise.resolve(id === conversation.id ? [userMessage, assistantMessage] : []));
    mocked.api.sendMessage.mockResolvedValue({ user_message: { ...userMessage, id: "message-3", content: "A follow-up" }, assistant_message: { ...assistantMessage, id: "message-4", content: "A real provider response" } });
    mocked.api.createConversation.mockResolvedValue({ ...conversation, id: "conversation-3", title: "New conversation" });
    mocked.api.renameConversation.mockImplementation((_id: string, title: string) => Promise.resolve({ ...conversation, title }));
    mocked.api.deleteConversation.mockResolvedValue(undefined);
    mocked.api.executeIntelligence.mockResolvedValue(queuedTask);
  });

  it("loads history, switches conversations, sends a message, and tracks a task", async () => {
    render(<ConversationWorkspace initialConversationId={conversation.id}/>);
    expect(await screen.findByText("I reviewed the plan.")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Second conversation"));
    await waitFor(() => expect(mocked.api.messages).toHaveBeenCalledWith(secondConversation.id));
    fireEvent.click(screen.getByText("Project notes"));
    await screen.findByText("I reviewed the plan.");

    fireEvent.change(screen.getByRole("textbox", { name: "Message NEURALOS" }), { target: { value: "A follow-up" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("A real provider response")).toBeInTheDocument();
    expect(mocked.api.sendMessage).toHaveBeenCalledWith(conversation.id, "A follow-up");

    fireEvent.click(screen.getByRole("button", { name: /Create task/ }));
    fireEvent.click(screen.getByRole("button", { name: "Queue task" }));
    expect(await screen.findByText("Multi-agent task started. Open it to follow the plan and agent activity.")).toBeInTheDocument();
    expect(mocked.api.executeIntelligence).toHaveBeenCalledWith("workspace-1", conversation.id, "A follow-up");
  });

  it("renames and deletes a conversation after confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<ConversationWorkspace initialConversationId={conversation.id}/>);
    await screen.findByText("I reviewed the plan.");
    fireEvent.click(screen.getByRole("button", { name: "Rename Project notes" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Conversation title" }), { target: { value: "Updated notes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(mocked.api.renameConversation).toHaveBeenCalledWith(conversation.id, "Updated notes"));
    fireEvent.click(screen.getByRole("button", { name: "Delete Updated notes" }));
    await waitFor(() => expect(mocked.api.deleteConversation).toHaveBeenCalledWith(conversation.id));
    expect(window.confirm).toHaveBeenCalled();
  });

  it("creates a saved conversation and selects it", async () => {
    render(<ConversationWorkspace/>);
    await screen.findByText("Project notes");
    fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(mocked.api.createConversation).toHaveBeenCalledWith("workspace-1"));
    expect(mocked.replace).toHaveBeenCalledWith("/conversations?id=conversation-3", { scroll: false });
    expect(await screen.findByText("Conversation created and saved.")).toBeInTheDocument();
  });

  it("shows API errors without losing the message draft", async () => {
    mocked.api.sendMessage.mockRejectedValue(new Error("Add GEMINI_API_KEY to enable replies."));
    render(<ConversationWorkspace initialConversationId={conversation.id}/>);
    await screen.findByText("I reviewed the plan.");
    const composer = screen.getByRole("textbox", { name: "Message NEURALOS" });
    fireEvent.change(composer, { target: { value: "Keep this draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Add GEMINI_API_KEY");
    expect(composer).toHaveValue("Keep this draft");
  });
});
