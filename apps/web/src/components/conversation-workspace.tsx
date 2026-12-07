"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Clipboard, LoaderCircle, MessageSquarePlus, Pencil, Plus, Search, Sparkles, Trash2, X, Zap } from "lucide-react";
import type { Agent, Conversation, Message, Task } from "@neuralos/shared-types";
import { CommandComposer } from "@/components/command-composer";
import { Button } from "@/components/ui/button";
import { ApiError, api } from "@/lib/api";
import { useWorkspace } from "@/components/workspace-provider";

const markdownComponents: Components = {
  pre: ({ children }) => <pre className="my-3 overflow-x-auto rounded-lg border border-border bg-background p-3 text-[13px] leading-relaxed">{children}</pre>,
  code: ({ className, children, ...props }) => <code className={`${className ?? ""} rounded bg-muted px-1 py-0.5 font-mono text-[.92em]`} {...props}>{children}</code>,
  a: ({ href, children, ...props }) => <a href={href} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2 hover:text-brand" {...props}>{children}</a>,
  table: ({ children }) => <div className="my-3 overflow-x-auto"><table className="w-full border-collapse text-[13px]">{children}</table></div>,
  th: ({ children }) => <th className="border border-border bg-muted px-2 py-1.5 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border border-border px-2 py-1.5">{children}</td>,
};

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function statusClass(status: Task["status"]) {
  if (status === "completed") return "text-success bg-success/10";
  if (status === "failed") return "text-danger bg-danger/10";
  if (status === "running" || status === "planning") return "text-brand bg-primary/10";
  return "text-warning bg-warning/[.08]";
}

export function ConversationWorkspace({ initialConversationId = null }: { initialConversationId?: string | null }) {
  const router = useRouter();
  const { workspace, loading: workspaceLoading, error: workspaceError } = useWorkspace();
  const workspaceId = workspace?.id;
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialConversationId);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [taskDraft, setTaskDraft] = useState("");
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  const selected = conversations.find((item) => item.id === selectedId) ?? null;
  const filteredConversations = useMemo(() => conversations.filter((item) => item.title.toLowerCase().includes(search.toLowerCase())), [conversations, search]);
  const selectedTasks = tasks.filter((item) => item.conversation_id === selectedId);

  function selectConversation(id: string | null) {
    setSelectedId(id);
    setMessages([]);
    setActionError("");
    setNotice("");
    if (id) {
      window.localStorage.setItem(`neuralos:conversation-id:${workspace?.id ?? ""}`, id);
      router.replace(`/conversations?id=${encodeURIComponent(id)}`, { scroll: false });
    } else {
      router.replace("/conversations", { scroll: false });
    }
  }

  async function reloadConversations() {
    if (!workspace) return;
    const items = await api.conversations(workspace.id);
    setConversations(items);
    return items;
  }

  useEffect(() => {
    if (workspaceLoading) return;
    if (!workspaceId) { setLoading(false); return; }
    let active = true;
    setLoading(true); setError("");
    setConversations([]); setMessages([]); setTasks([]); setSelectedId(null);
    Promise.all([api.conversations(workspaceId), api.tasks(workspaceId), api.agents(workspaceId)]).then(([items, workspaceTasks, workspaceAgents]) => {
      if (!active) return;
      setConversations(items); setTasks(workspaceTasks);
      setAgents(workspaceAgents);
      const saved = window.localStorage.getItem(`neuralos:conversation-id:${workspaceId}`);
      const preferred = initialConversationId ?? saved;
      const nextId = (preferred && items.some((item) => item.id === preferred) ? preferred : items[0]?.id) ?? null;
      setSelectedId(nextId);
      if (nextId) window.localStorage.setItem(`neuralos:conversation-id:${workspaceId}`, nextId);
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not load conversations.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspaceId, workspaceLoading, initialConversationId]);

  useEffect(() => {
    if (!selectedId || !workspaceId) { setMessages([]); return; }
    let active = true;
    setMessagesLoading(true); setActionError("");
    api.messages(selectedId).then((items) => {
      if (!active) return;
      setMessages(items);
      if (items.length === 0) {
        const pendingDraft = window.sessionStorage.getItem(`neuralos:pending-draft:${selectedId}`);
        const pendingError = window.sessionStorage.getItem(`neuralos:pending-error:${selectedId}`);
        if (pendingDraft) { setDraft(pendingDraft); window.sessionStorage.removeItem(`neuralos:pending-draft:${selectedId}`); }
        if (pendingError) { setActionError(pendingError); window.sessionStorage.removeItem(`neuralos:pending-error:${selectedId}`); }
      }
    })
      .catch((cause: unknown) => { if (active) setActionError(cause instanceof Error ? cause.message : "Could not load this conversation."); })
      .finally(() => { if (active) setMessagesLoading(false); });
    return () => { active = false; };
  }, [selectedId, workspaceId]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, sending]);

  async function createConversation() {
    if (!workspace) return;
    setActionError("");
    try {
      const conversation = await api.createConversation(workspace.id);
      setConversations((current) => [conversation, ...current]);
      selectConversation(conversation.id);
      setNotice("Conversation created and saved.");
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : "Could not create a conversation."); }
  }

  async function sendMessage() {
    if (!selectedId || !draft.trim()) return;
    const content = draft.trim();
    setSending(true); setActionError(""); setNotice("");
    try {
      if (selectedAgentId) {
        await api.executeAgent(selectedAgentId, content, selectedId);
        const refreshedMessages = await api.messages(selectedId);
        setMessages(refreshedMessages);
      } else {
        const pair = await api.sendMessage(selectedId, content);
        setMessages((current) => [...current, pair.user_message, pair.assistant_message]);
      }
      setDraft("");
      const refreshed = await reloadConversations();
      if (refreshed) setConversations(refreshed);
    } catch (cause) {
      setActionError(cause instanceof ApiError ? cause.message : cause instanceof Error ? cause.message : "The message could not be sent.");
    } finally { setSending(false); }
  }

  async function saveRename(id: string) {
    const nextTitle = editTitle.trim();
    if (!nextTitle) return;
    try {
      const updated = await api.renameConversation(id, nextTitle);
      setConversations((current) => current.map((item) => item.id === id ? updated : item));
      setEditingId(null); setNotice("Conversation renamed."); setActionError("");
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : "Could not rename the conversation."); }
  }

  async function removeConversation(item: Conversation) {
    if (!window.confirm(`Delete “${item.title}” and its messages? This cannot be undone.`)) return;
    try {
      await api.deleteConversation(item.id);
      const remaining = conversations.filter((conversation) => conversation.id !== item.id);
      setConversations(remaining);
      if (selectedId === item.id) selectConversation(remaining[0]?.id ?? null);
      setNotice("Conversation deleted."); setActionError("");
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : "Could not delete the conversation."); }
  }

  async function createTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace || !selectedId || !taskDraft.trim()) return;
    setCreatingTask(true); setActionError(""); setNotice("");
    try {
      const task = await api.executeIntelligence(workspace.id, selectedId, taskDraft.trim());
      setTasks((current) => [task, ...current]); setTaskDraft(""); setShowTaskForm(false); setNotice("Multi-agent task started. Open it to follow the plan and agent activity.");
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : "Could not create the task."); }
    finally { setCreatingTask(false); }
  }

  async function copyMessage(message: Message) {
    try { await navigator.clipboard.writeText(message.content); setCopiedId(message.id); window.setTimeout(() => setCopiedId(null), 1600); }
    catch { setActionError("Clipboard access is unavailable in this browser."); }
  }

  const needsWorkspace = !workspaceLoading && !workspace && !workspaceError;

  return <div className="flex min-h-[calc(100vh-66px)] flex-col px-4 py-5 md:px-7 md:py-7">
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col overflow-hidden panel lg:flex-row">
      <aside className="flex max-h-[250px] w-full shrink-0 flex-col border-b border-border lg:max-h-none lg:w-[300px] lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between border-b border-border p-4"><div><h1 className="text-sm font-semibold">Conversations</h1><p className="mt-1 text-[13px] text-quiet">Saved to {workspace?.name ?? "your workspace"}</p></div><Button size="icon" aria-label="New conversation" title="New conversation" onClick={() => void createConversation()} disabled={!workspace || loading}><MessageSquarePlus size={16}/></Button></div>
        <label className="mx-3 my-3 flex h-9 items-center gap-2 rounded-lg border border-border bg-muted px-2.5"><Search size={14} className="text-quiet"/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search conversations" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-quiet" aria-label="Search conversations"/></label>
        <div className="flex-1 space-y-1 overflow-y-auto px-2 pb-3">
          {loading || workspaceLoading ? <div className="space-y-2 p-2"><div className="h-11 animate-pulse rounded-lg bg-muted"/><div className="h-11 animate-pulse rounded-lg bg-muted"/></div>
            : error || workspaceError ? <p role="alert" className="m-2 rounded-lg border border-danger/10 bg-danger/[.05] p-3 text-[13px] leading-relaxed text-danger">{error || workspaceError}</p>
            : needsWorkspace ? <p className="m-2 rounded-lg border border-dashed border-border p-4 text-center text-[13px] text-quiet">Connect Supabase and sign in to load saved conversations.</p>
            : filteredConversations.length === 0 ? <div className="p-5 text-center"><div className="text-[13px] text-subtle">{search ? "No matches" : "No conversations yet"}</div><p className="mb-0 mt-1 text-[13px] text-quiet">{search ? "Try another title." : "Start one and your history will stay here."}</p></div>
            : filteredConversations.map((conversation) => <div key={conversation.id} className={`group rounded-xl border px-3 py-2.5 transition-colors ${selectedId === conversation.id ? "border-primary/20 bg-primary/[.07]" : "border-transparent hover:border-border hover:bg-muted"}`}>
              {editingId === conversation.id ? <form onSubmit={(event) => {event.preventDefault();void saveRename(conversation.id);}} className="flex items-center gap-1"><input autoFocus value={editTitle} onChange={(event) => setEditTitle(event.target.value)} maxLength={120} className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-[13px] outline-none" aria-label="Conversation title"/><button className="rounded p-1 text-success" aria-label="Save title"><Check size={14}/></button><button type="button" onClick={() => setEditingId(null)} className="rounded p-1 text-quiet" aria-label="Cancel rename"><X size={14}/></button></form>
                : <div className="flex items-center gap-2"><button onClick={() => selectConversation(conversation.id)} className="min-w-0 flex-1 text-left"><div className="truncate text-[13px] font-medium text-foreground">{conversation.title}</div><div className="mt-1 truncate text-[13px] text-quiet">{new Date(conversation.updated_at).toLocaleDateString()} · {conversation.status}</div></button><div className="flex opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100"><button onClick={() => {setEditingId(conversation.id);setEditTitle(conversation.title);}} aria-label={`Rename ${conversation.title}`} title="Rename" className="rounded p-1.5 text-quiet hover:text-foreground"><Pencil size={13}/></button><button onClick={() => void removeConversation(conversation)} aria-label={`Delete ${conversation.title}`} title="Delete" className="rounded p-1.5 text-quiet hover:text-danger"><Trash2 size={13}/></button></div></div>}
            </div>)}
        </div>
        {selectedTasks.length > 0 && <div className="max-h-40 overflow-y-auto border-t border-border p-3"><div className="mb-2 text-[13px] font-semibold tracking-wide text-quiet">TASKS IN THIS CHAT</div>{selectedTasks.map((task) => <Link href={`/tasks/${task.id}`} key={task.id} className="mb-1.5 block rounded-lg border border-border bg-muted px-2.5 py-2 hover:bg-muted"><div className="truncate text-[13px] text-subtle">{task.objective}</div><span className={`mt-1 inline-flex rounded px-1.5 py-0.5 text-[13px] uppercase tracking-wide ${statusClass(task.status)}`}>{task.status.replace("_", " ")}</span></Link>)}</div>}
      </aside>

      <section className="flex min-h-[560px] min-w-0 flex-1 flex-col">
        {selected ? <>
          <header className="flex min-h-[62px] flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 md:px-6"><div className="min-w-0"><div className="truncate text-sm font-semibold">{selected.title}</div><div className="mt-1 text-[13px] text-quiet">Conversation · {workspace?.name}</div></div><Button variant="outline" size="sm" onClick={() => {setShowTaskForm((value) => !value);setTaskDraft(messages.filter((message) => message.role === "user").at(-1)?.content ?? "");}}><Plus size={14}/>Create task</Button></header>
          {showTaskForm && <form onSubmit={createTask} className="border-b border-border bg-muted px-4 py-3 md:px-6"><label className="mb-2 block text-[13px] font-medium text-subtle">Task objective<textarea autoFocus value={taskDraft} onChange={(event) => setTaskDraft(event.target.value)} rows={2} maxLength={20000} placeholder="Describe the task to track…" className="mt-2 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-[13px] outline-none focus:border-primary/30"/></label><div className="flex justify-end gap-2"><Button type="button" variant="ghost" size="sm" onClick={() => setShowTaskForm(false)}>Cancel</Button><Button type="submit" size="sm" disabled={creatingTask || !taskDraft.trim()}>{creatingTask ? <LoaderCircle size={13} className="animate-spin"/> : <Zap size={13}/>}Queue task</Button></div></form>}
          <div className="flex-1 overflow-y-auto px-4 py-5 md:px-8">
            {messagesLoading ? <div className="mx-auto max-w-3xl space-y-4"><div className="h-20 animate-pulse rounded-xl bg-muted"/><div className="ml-12 h-24 animate-pulse rounded-xl bg-muted"/></div>
              : messages.length === 0 ? <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center"><span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/15 bg-primary/[.06] text-brand"><Sparkles size={21}/></span><h2 className="text-sm font-medium text-foreground">A clear space to think</h2><p className="mt-2 max-w-sm text-[13px] leading-relaxed text-quiet">Send a message to get a response from your configured AI provider. Conversation history is saved to your workspace.</p></div>
                : <div className="mx-auto max-w-3xl space-y-6">{messages.filter((message) => message.role === "user" || message.role === "assistant" || message.role === "agent").map((message) => <article key={message.id} className={`flex gap-3 ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                  {message.role === "assistant" && <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-primary/15 bg-primary/[.06] text-brand"><Sparkles size={14}/></span>}
                  <div className={`min-w-0 max-w-[88%] rounded-2xl px-4 py-3 ${message.role === "user" ? "bg-primary/[.13] text-foreground" : "border border-border bg-muted text-foreground"}`}><div className="mb-2 flex items-center justify-between gap-5 text-[13px] text-quiet"><span>{message.role === "user" ? "You" : message.role === "agent" ? `${agents.find((agent) => agent.id === (message as Message & { agent_id?: string }).agent_id)?.name ?? "Agent"}` : "NEURALOS"}</span><span>{formatTime(message.created_at)}</span></div><div className="prose prose-invert max-w-none break-words text-[13px] leading-6 prose-p:my-2 prose-p:first:mt-0 prose-p:last:mb-0 prose-ul:my-2 prose-ol:my-2 prose-li:my-0 prose-headings:my-3 prose-headings:text-foreground prose-blockquote:border-primary/30 prose-hr:border-border"><ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{message.content}</ReactMarkdown></div><div className="mt-2 flex justify-end"><button onClick={() => void copyMessage(message)} className="flex items-center gap-1 rounded px-1.5 py-1 text-[13px] text-quiet hover:bg-muted hover:text-subtle" aria-label="Copy message"><Clipboard size={11}/>{copiedId === message.id ? "Copied" : "Copy"}</button></div></div>
                  {message.role === "user" && <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border bg-muted text-[13px] font-semibold">YOU</span>}
                </article>)}</div>}
            {sending && <div className="mx-auto mt-5 flex max-w-3xl items-center gap-3 text-[13px] text-quiet"><span className="flex h-8 w-8 items-center justify-center rounded-xl border border-primary/15 bg-primary/[.06] text-brand"><LoaderCircle size={15} className="animate-spin"/></span>NEURALOS is preparing a reply…</div>}
            <div ref={bottomRef}/>
          </div>
          <div className="border-t border-border p-3 md:p-5"><div className="mx-auto max-w-3xl">{(actionError || notice) && <div role={actionError ? "alert" : "status"} className={`mb-3 rounded-lg border px-3 py-2.5 text-[13px] leading-relaxed ${actionError ? "border-warning/15 bg-warning/[.05] text-warning" : "border-success/10 bg-success/[.04] text-success"}`}>{actionError || notice}</div>}<label className="mb-2 flex items-center gap-2 text-[13px] text-quiet">Reply with<select value={selectedAgentId} onChange={(event) => setSelectedAgentId(event.target.value)} className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px] text-subtle"><option value="">NEURALOS assistant</option>{agents.filter((agent) => agent.is_active).map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label><CommandComposer value={draft} onChange={setDraft} onSubmit={sendMessage} isSubmitting={sending} disabled={messagesLoading} placeholder={selectedAgentId ? "Send a task to the selected agent…" : "Message NEURALOS…"}/><div className="mt-2 text-center text-[13px] text-quiet">{selectedAgentId ? "One selected agent will run; its input, response, and execution record are saved." : "AI replies are generated by the configured provider. Select one agent to route a message to it."}</div></div></div>
        </> : <div className="flex flex-1 flex-col items-center justify-center px-6 text-center"><span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-muted text-quiet"><MessageSquarePlus size={19}/></span><h2 className="text-sm font-medium text-subtle">Choose a conversation or start fresh</h2><p className="mb-5 mt-2 max-w-sm text-[13px] leading-relaxed text-quiet">Your saved chats are scoped to {workspace?.name ?? "the selected workspace"}.</p><Button onClick={() => void createConversation()} disabled={!workspace || loading}><Plus size={15}/>New conversation</Button></div>}
      </section>
    </div>
  </div>;
}
