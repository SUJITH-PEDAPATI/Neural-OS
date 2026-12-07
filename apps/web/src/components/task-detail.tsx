"use client";

import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Clock3, LoaderCircle, Target, XCircle } from "lucide-react";
import type { Agent, Task } from "@neuralos/shared-types";
import { api, type IntelligenceEvent, type IntelligenceMessage, type IntelligenceSubtask } from "@/lib/api";
import { useWorkspace } from "@/components/workspace-provider";

const activeStatuses = new Set(["queued", "planning", "running", "waiting_approval"]);
const statusColor = (status: string) => status === "completed" ? "text-success" : status === "failed" || status === "cancelled" ? "text-danger" : "text-warning";

export function TaskDetail({ taskId }: { taskId: string }) {
  const { workspace, loading: workspaceLoading } = useWorkspace();
  const [task, setTask] = useState<Task | null>(null);
  const [plan, setPlan] = useState<{ subtasks?: { subtask_id: string; description: string; assigned_agent_id: string; dependencies: string[]; priority: number }[] }>({});
  const [agents, setAgents] = useState<IntelligenceSubtask[]>([]);
  const [events, setEvents] = useState<IntelligenceEvent[]>([]);
  const [messages, setMessages] = useState<IntelligenceMessage[]>([]);
  const [specialists, setSpecialists] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const taskStatus = task?.status;

  useEffect(() => {
    if (!workspace?.id) return;
    let alive = true;
    api.agents(workspace.id).then((rows) => { if (alive) setSpecialists(rows); }).catch(() => undefined);
    return () => { alive = false; };
  }, [workspace?.id]);

  const refresh = useCallback(async () => {
    const [current, planData, agentData, eventData, messageData] = await Promise.all([
      api.task(taskId), api.intelligencePlan(taskId), api.intelligenceAgents(taskId), api.intelligenceEvents(taskId), api.intelligenceMessages(taskId),
    ]);
    setTask(current); setPlan(planData.plan ?? {}); setAgents(agentData); setEvents(eventData); setMessages(messageData);
  }, [taskId]);

  useEffect(() => {
    if (workspaceLoading || !workspace) return;
    let alive = true;
    const load = async () => {
      try { await refresh(); if (alive) setError(""); }
      catch (cause) { if (alive) setError(cause instanceof Error ? cause.message : "Could not load task activity."); }
      finally { if (alive) setLoading(false); }
    };
    void load();
    const timer = window.setInterval(() => { if (alive && (!taskStatus || activeStatuses.has(taskStatus))) void load(); }, 1600);
    return () => { alive = false; window.clearInterval(timer); };
  }, [refresh, workspace, workspaceLoading, taskStatus]);

  async function cancel() {
    setBusy(true); setError("");
    try { await api.cancelIntelligence(taskId); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not cancel this task."); }
    finally { setBusy(false); }
  }

  const subtaskSpecs = plan.subtasks ?? [];
  const byKey = new Map(agents.map((item) => [item.subtask_key, item]));
  const finalResponse = typeof task?.result?.final_response === "string" ? task.result.final_response : "";

  return <div className="shell-grid min-h-[calc(100vh-66px)] px-5 py-8 md:px-8 md:py-10"><div className="mx-auto max-w-4xl">
    <Link href="/dashboard" className="mb-7 inline-flex items-center gap-2 text-[13px] text-quiet hover:text-foreground"><ArrowLeft size={14}/>Workspace dashboard</Link>
    <div className="panel p-6 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4"><div className="flex items-start gap-4"><span className="flex h-11 w-11 items-center justify-center rounded-xl border border-primary/15 bg-primary/[.06] text-brand"><Target size={19}/></span><div><div className="text-[13px] font-medium tracking-widest text-brand">MULTI-AGENT TASK</div><h1 className="mt-2 font-semibold">{task?.objective ?? "Task detail"}</h1></div></div>{task && activeStatuses.has(task.status) && <button onClick={() => void cancel()} disabled={busy} className="inline-flex items-center gap-2 rounded-lg border border-danger/15 px-3 py-2 text-[13px] text-danger disabled:opacity-50"><XCircle size={14}/>{busy ? "Cancelling…" : "Cancel task"}</button>}</div>
      {loading ? <div className="mt-8 flex items-center gap-2 text-[13px] text-quiet"><LoaderCircle size={14} className="animate-spin"/>Loading task…</div>
        : error ? <div role="alert" className="mt-7 rounded-lg border border-danger/10 bg-danger/[.04] p-3 text-[13px] text-danger">{error}</div>
        : task && <div className="mt-7 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2"><section className="rounded-xl border border-border p-4"><div className="flex items-center gap-2 text-[13px] text-quiet"><Clock3 size={12}/>SUPERVISOR STATUS</div><div className={`mt-2 text-sm font-medium capitalize ${statusColor(task.status)}`}>{task.status.replaceAll("_", " ")}</div><div className="mt-1 text-[13px] text-quiet">Priority {task.priority} · created {new Date(task.created_at).toLocaleString()}</div></section><section className="rounded-xl border border-border p-4"><div className="text-[13px] text-quiet">OBJECTIVE</div><p className="mb-0 mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-subtle">{task.objective}</p>{task.conversation_id && <Link href={`/conversations?id=${encodeURIComponent(task.conversation_id)}`} className="mt-3 inline-block text-[13px] text-brand">Open linked conversation →</Link>}</section></div>
          <section className="rounded-xl border border-border p-4"><h2 className="section-title text-subtle">Execution plan and agent states</h2>{subtaskSpecs.length ? <div className="mt-3 grid gap-2 md:grid-cols-2">{subtaskSpecs.map((item) => { const state = byKey.get(item.subtask_id); const agentName = specialists.find((agent) => agent.id === item.assigned_agent_id)?.name ?? item.assigned_agent_id.slice(0, 8); const output = messages.find((message) => message.message_type === "task_completed" && message.correlation_id === item.subtask_id)?.content; return <article key={item.subtask_id} className="rounded-lg border border-border bg-muted p-3"><div className="flex items-center justify-between gap-2"><div className="text-[13px] font-medium text-foreground">{item.subtask_id}</div><span className={`text-[13px] uppercase ${statusColor(state?.status ?? "queued")}`}>{state?.status ?? "queued"}</span></div><p className="mb-0 mt-1 text-[13px] leading-relaxed text-subtle">{item.description}</p><div className="mt-2 text-[13px] text-quiet">{agentName} · {item.dependencies.length ? `Depends on ${item.dependencies.join(", ")}` : "No dependencies"}</div>{state?.error_message && <p className="mb-0 mt-2 text-[13px] text-danger">{state.error_message}</p>}{output && <details className="mt-2"><summary className="cursor-pointer text-[13px] text-brand">Inspect subtask output</summary><div className="prose prose-invert mt-2 max-h-48 overflow-auto break-words text-[13px] leading-relaxed prose-a:text-accent"><ReactMarkdown remarkPlugins={[remarkGfm]}>{output}</ReactMarkdown></div></details>}</article>; })}</div> : <p className="mb-0 mt-2 text-[13px] text-quiet">Waiting for the supervisor to create and validate the plan.</p>}</section>
          {finalResponse && <section className="rounded-xl border border-success/10 bg-success/[.025] p-4"><h2 className="section-title text-success">Final synthesis</h2><pre className="mb-0 mt-3 whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-subtle">{finalResponse}</pre></section>}
          {task.error_message && <div className="rounded-lg border border-danger/10 p-3 text-[13px] text-danger">{task.error_message}</div>}
          <section className="rounded-xl border border-border p-4"><h2 className="section-title text-subtle">Execution timeline</h2><div className="mt-3 max-h-64 space-y-2 overflow-y-auto">{events.length ? events.map((event) => <div key={event.id} className="flex gap-3 text-[13px]"><time className="w-28 shrink-0 text-quiet">{new Date(event.created_at).toLocaleTimeString()}</time><span className="text-brand">{event.event_type}</span><span className="truncate text-quiet">{JSON.stringify(event.payload)}</span></div>) : <p className="mb-0 text-[13px] text-quiet">No persisted events yet.</p>}</div></section>
          <details className="rounded-xl border border-border p-4"><summary className="cursor-pointer text-[13px] font-semibold text-subtle">Structured agent communications ({messages.length})</summary><div className="mt-3 space-y-2">{messages.map((message) => <article key={message.id} className="rounded-lg bg-muted p-3"><div className="text-[13px] uppercase text-brand">{message.message_type} · {new Date(message.created_at).toLocaleTimeString()}</div><p className="mb-0 mt-1 whitespace-pre-wrap text-[13px] text-subtle">{message.content}</p></article>)}</div></details>
        </div>}
    </div>
  </div></div>;
}
