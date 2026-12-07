import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VoiceInterface } from "@/components/voice-interface";

const mocked = vi.hoisted(() => ({
  workspace: { id: "workspace-1", name: "Test Space", role: "owner" },
  api: { conversations: vi.fn(), messages: vi.fn(), createConversation: vi.fn(), sendMessage: vi.fn() },
}));

vi.mock("@/components/workspace-provider", () => ({ useWorkspace: () => ({ workspace: mocked.workspace, loading: false }) }));
vi.mock("@/lib/api", () => ({ api: mocked.api, ApiError: class ApiError extends Error {} }));

const conversation = { id: "conversation-1", workspace_id: "workspace-1", user_id: "user-1", title: "Voice notes", status: "active", metadata: {}, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" };
const pair = {
  user_message: { id: "message-1", conversation_id: conversation.id, role: "user", content: "typed fallback", metadata: {}, created_at: "2026-12-01T00:00:00Z" },
  assistant_message: { id: "message-2", conversation_id: conversation.id, role: "assistant", content: "Saved reply", metadata: {}, created_at: "2026-12-01T00:01:00Z" },
};

class FakeRecognition {
  static instance: FakeRecognition | undefined;
  lang = ""; continuous = false; interimResults = false;
  onresult: ((event: never) => void) | null = null;
  onerror: ((event: never) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn(); stop = vi.fn(); abort = vi.fn();
  constructor() { FakeRecognition.instance = this; }
}

class FakeUtterance {
  lang = ""; rate = 1; pitch = 1; voice: SpeechSynthesisVoice | null = null;
  onstart: (() => void) | null = null; onend: (() => void) | null = null;
  onerror: (() => void) | null = null; onpause: (() => void) | null = null;
  onresume: (() => void) | null = null;
  constructor(readonly text: string) {}
}

describe("VoiceInterface", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
    FakeRecognition.instance = undefined;
    delete (window as Window & { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as Window & { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    mocked.api.conversations.mockResolvedValue([]);
    mocked.api.messages.mockResolvedValue([]);
    mocked.api.createConversation.mockResolvedValue(conversation);
    mocked.api.sendMessage.mockResolvedValue(pair);
  });

  it("keeps text fallback and routes the message through the saved conversation API", async () => {
    render(<VoiceInterface/>);
    expect(await screen.findByText(/not supported by this browser/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Transcript/), { target: { value: "typed fallback" } });
    fireEvent.click(screen.getByRole("button", { name: /Send to conversation/ }));
    await waitFor(() => expect(mocked.api.createConversation).toHaveBeenCalledWith("workspace-1", "typed fallback"));
    await waitFor(() => expect(mocked.api.sendMessage).toHaveBeenCalledWith(conversation.id, "typed fallback"));
    expect(await screen.findByText("Saved reply")).toBeInTheDocument();
  });

  it("loads an existing conversation and history without creating a voice-only session", async () => {
    mocked.api.conversations.mockResolvedValue([conversation]);
    mocked.api.messages.mockResolvedValue([pair.user_message, pair.assistant_message]);
    render(<VoiceInterface/>);
    expect(await screen.findByText("Saved reply")).toBeInTheDocument();
    expect(mocked.api.createConversation).not.toHaveBeenCalled();
  });

  it("starts recognition only after a click, previews the transcript, and submits once", async () => {
    mocked.api.conversations.mockResolvedValue([conversation]);
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: FakeRecognition });
    render(<VoiceInterface/>);
    const start = await screen.findByRole("button", { name: "Start microphone" });
    await waitFor(() => expect(start).toBeEnabled());
    expect(FakeRecognition.instance).toBeUndefined();
    fireEvent.click(start);
    expect(FakeRecognition.instance?.start).toHaveBeenCalledTimes(1);
    FakeRecognition.instance?.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "spoken words" } }] } as never);
    FakeRecognition.instance?.onend?.();
    expect(await screen.findByLabelText(/Transcript/)).toHaveValue("spoken words");
    fireEvent.click(screen.getByRole("button", { name: /Send to conversation/ }));
    await waitFor(() => expect(mocked.api.sendMessage).toHaveBeenCalledTimes(1));
    expect(mocked.api.sendMessage).toHaveBeenCalledWith(conversation.id, "spoken words");
    expect(FakeRecognition.instance?.start).toHaveBeenCalledTimes(1);
  });

  it("explains a microphone permission denial", async () => {
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: FakeRecognition });
    render(<VoiceInterface/>);
    const start = await screen.findByRole("button", { name: "Start microphone" });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    FakeRecognition.instance?.onerror?.({ error: "not-allowed" } as never);
    expect(await screen.findByText(/Microphone permission was denied/)).toBeInTheDocument();
  });

  it("speaks a saved assistant reply, pauses, resumes, and stops playback", async () => {
    mocked.api.conversations.mockResolvedValue([conversation]);
    mocked.api.messages.mockResolvedValue([pair.assistant_message]);
    const synthesis = { getVoices: vi.fn(() => []), addEventListener: vi.fn(), removeEventListener: vi.fn(), speak: vi.fn(), pause: vi.fn(), resume: vi.fn(), cancel: vi.fn() };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synthesis });
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    render(<VoiceInterface/>);
    expect(await screen.findByText("Saved reply")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Speak latest" }));
    expect(synthesis.speak).toHaveBeenCalledTimes(1);
    const utterance = synthesis.speak.mock.calls[0][0] as unknown as FakeUtterance;
    act(() => utterance.onstart?.());
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(synthesis.pause).toHaveBeenCalledTimes(1);
    act(() => utterance.onpause?.());
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(synthesis.resume).toHaveBeenCalledTimes(1);
    act(() => utterance.onresume?.());
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(synthesis.cancel).toHaveBeenCalled();
  });
});
