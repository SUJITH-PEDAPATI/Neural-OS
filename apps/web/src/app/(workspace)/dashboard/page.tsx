"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Activity, ArrowRight, ArrowUpRight, Bot, CheckCircle2, Clock3, MessageSquare, Network, Plus, Sparkles, Target } from "lucide-react";
import type { AgentOverview, DashboardData } from "@neuralos/shared-types";
import { CommandComposer } from "@/components/command-composer";
import NeuralCore, { type CoreStatus } from "@/components/neural-core";
import { Button } from "@/components/ui/button";
import { ApiError, api, type AnalyticsSnapshot } from "@/lib/api";
import { useWorkspace } from "@/components/workspace-provider";

const prompts = ["Summarize a project brief", "Draft a project plan", "Compare a few approaches"];
const time = (value: string) => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });

function Status({ value }: { value: string }) {
  const tone = value === "completed" ? "bg-success/10 text-success" : value === "failed" ? "bg-danger/10 text-danger"
    : value === "running" || value === "planning" ? "bg-primary/10 text-brand" : "bg-muted text-subtle";
  return <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium capitalize ${tone}`}><span className="size-1.5 rounded-full bg-current"/>{value.replaceAll("_", " ")}</span>;
}

function DashboardPanel({ title, children, href, link, className = "" }: { title: string; children: ReactNode; href: string; link: string; className?: string }) {
  return <section className={`panel min-w-0 p-5 lg:p-6 ${className}`}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-[17px] font-semibold tracking-tight">{title}</h3>
      <Link href={href} className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-brand hover:underline">{link}<ArrowUpRight size={14}/></Link>
    </div>
    {children}
  </section>;
}

export default function DashboardPage() {
  const router = useRouter();
  const { workspace, loading: workspaceLoading, error: workspaceError } = useWorkspace();
  const workspaceId = workspace?.id;
  const [data, setData] = useState<DashboardData | null>(null);
  const [agentOverview, setAgentOverview] = useState<AgentOverview | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [command, setCommand] = useState("");
  const [taskDraft, setTaskDraft] = useState("");
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [busy, setBusy] = useState<"command" | "task" | null>(null);
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    setData(null);
    setAgentOverview(null);
    setAnalytics(null);
    setError("");
    setLoading(Boolean(workspaceId));
    if (!workspaceId) return;
    let active = true;
    const end = new Date();
    const start = new Date(end.getTime() - 29 * 86_400_000);
    const day = (date: Date) => date.toISOString().slice(0, 10);
    api.dashboard(workspaceId).then((result) => { if (active) setData(result); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load workspace activity."); })
      .finally(() => { if (active) setLoading(false); });
    api.agentOverview(workspaceId).then((result) => { if (active) setAgentOverview(result); }).catch(() => {});
    api.analytics(workspaceId, day(start), day(end)).then((result) => { if (active) setAnalytics(result); }).catch(() => {});
    return () => { active = false; };
  }, [workspaceId, refresh]);

  function focusCommand(value?: string) {
    if (value) setCommand(value);
    document.getElementById("workspace-command")?.focus();
  }

  async function startConversation() {
    if (!workspace || !command.trim() || busy) return;
    const prompt = command.trim();
    setBusy("command"); setActionError(""); setNotice("");
    try {
      const conversation = await api.createConversation(workspace.id);
      try {
        await api.sendMessage(conversation.id, prompt);
        setNotice("Reply saved to your conversation.");
      } catch (cause) {
        const message = cause instanceof ApiError ? cause.message : "The AI reply could not be generated. Your draft is ready in the new conversation.";
        window.sessionStorage.setItem(`neuralos:pending-draft:${conversation.id}`, prompt);
        window.sessionStorage.setItem(`neuralos:pending-error:${conversation.id}`, message);
      }
      router.push(`/conversations?id=${encodeURIComponent(conversation.id)}`);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Could not start the conversation.");
    } finally {
      setBusy(null);
    }
  }

  async function createQuickTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace || !taskDraft.trim() || busy) return;
    setBusy("task"); setActionError(""); setNotice("");
    try {
      const task = await api.createTask(workspace.id, null, taskDraft.trim());
      setData((current) => current ? { ...current, active_task_count: current.active_task_count + 1, recent_tasks: [task, ...current.recent_tasks].slice(0, 5) } : current);
      setTaskDraft(""); setShowTaskForm(false); setNotice("Task saved as queued.");
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Could not create the task.");
    } finally {
      setBusy(null);
    }
  }

  const coreStatus: CoreStatus = busy === "command" ? "processing" : actionError ? "error" : notice ? "success" : (agentOverview?.executing_agents ?? 0) > 1 ? "collaborating" : "idle";
  const usage = analytics?.overview;
  const tokenCount = usage?.metered_requests ? usage.input_tokens + usage.output_tokens : data?.token_usage;
  const estimatedCost = usage?.estimated_cost;
  const models = analytics?.models.filter(({ requests }) => requests > 0).map(({ model }) => model) ?? [];
  const metrics = [
    { label: "Conversations", value: data?.conversation_count, icon: MessageSquare, tone: "bg-secondary/10 text-secondary" },
    { label: "Active tasks", value: data?.active_task_count, icon: Clock3, tone: "bg-primary/10 text-brand" },
    { label: "Completed tasks", value: data?.completed_task_count, icon: CheckCircle2, tone: "bg-success/10 text-success" },
    { label: "Available agents", value: data?.available_agent_count, icon: Bot, tone: "bg-accent/10 text-accent" },
  ];

  return <div className="shell-grid page-gutter pb-12 pt-7 md:pt-10">
    <div className="mx-auto max-w-[1480px]">
      <section className="hero-field panel relative isolate grid overflow-hidden lg:grid-cols-[minmax(0,1.65fr)_minmax(240px,1fr)]">
        <div className="relative z-10 min-w-0 px-5 pb-5 pt-6 sm:px-8 sm:pb-7 sm:pt-8 xl:pl-10">
          <p className="mb-4 flex items-center gap-2 text-[13px] font-semibold text-brand"><Sparkles size={16}/> Command Center</p>
          <h1 className="!text-[length:var(--hero-title)]">What are we working on?</h1>
          <p className="mb-6 mt-3 max-w-xl text-[15px] text-subtle">{workspace ? `Ask NEURALOS a question or start an objective in ${workspace.name}.` : "Sign in to a configured workspace to start a conversation."}</p>
          <CommandComposer inputId="workspace-command" value={command} onChange={setCommand} onSubmit={startConversation} isSubmitting={busy === "command"} disabled={!workspace || busy === "task"} placeholder="Describe an objective or ask NEURALOS a question…" compact/>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {prompts.map((prompt) => <button key={prompt} disabled={!workspace || Boolean(busy)} onClick={() => focusCommand(prompt)} className="rounded-lg border border-border bg-surface/75 px-2.5 py-1.5 text-[13px] text-subtle hover:border-border-strong hover:text-brand disabled:opacity-60">{prompt}</button>)}
          </div>
          {(actionError || notice) && <p role={actionError ? "alert" : "status"} className={`mt-3 text-sm ${actionError ? "text-danger" : "text-success"}`}>{actionError || notice}</p>}
        </div>
        <div className="relative flex min-h-36 items-center justify-center overflow-hidden lg:min-h-full" aria-label="Neural core">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,hsl(var(--primary)/.14),transparent_68%)]"/>
          <div className="relative h-[145px] w-full max-w-96 sm:h-44 lg:absolute lg:inset-0 lg:h-full lg:max-w-none"><NeuralCore status={coreStatus}/></div>
          <button type="button" onClick={() => focusCommand()} disabled={!workspace || Boolean(busy)} className="absolute bottom-3 right-4 inline-flex items-center gap-2 rounded-lg border border-border bg-surface/85 px-3 py-2 text-[13px] text-subtle hover:border-primary/35 hover:text-brand disabled:cursor-default lg:bottom-5 lg:right-6" aria-label="Focus command input">
            <span className={`size-1.5 rounded-full ${coreStatus === "error" ? "bg-danger" : coreStatus === "success" ? "bg-success" : "bg-accent"}`}/>
            <span className="capitalize">{coreStatus === "idle" ? "Neural core" : coreStatus}</span>
          </button>
        </div>
      </section>

      <div className="mb-4 mt-9 flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="section-title">Workspace overview</h2><p className="mt-1 text-sm text-quiet">{workspace ? "Live workspace data" : "Workspace data appears after you connect and sign in."}</p></div>
        <Button variant="outline" size="sm" onClick={() => setShowTaskForm((visible) => !visible)} disabled={!workspace}><Plus size={16}/>New tracked task</Button>
      </div>
      {showTaskForm && <form onSubmit={createQuickTask} className="panel mb-4 p-5">
        <label className="block text-sm font-medium">Task objective<textarea autoFocus value={taskDraft} onChange={(event) => setTaskDraft(event.target.value)} rows={2} maxLength={20000} className="mt-2 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm"/></label>
        <div className="mt-3 flex justify-end gap-2"><Button type="button" variant="ghost" size="sm" onClick={() => setShowTaskForm(false)}>Cancel</Button><Button type="submit" size="sm" disabled={Boolean(busy) || !taskDraft.trim()}>{busy === "task" ? "Saving…" : "Save task"}</Button></div>
      </form>}
      {workspaceLoading || loading ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="status" aria-label="Loading workspace activity">
        {metrics.map(({ label }) => <div key={label} className="panel h-28 animate-pulse"/>)}
      </div> : workspaceError || error ? <div role="alert" className="panel flex flex-wrap items-center gap-3 p-5 text-danger">{workspaceError || error}{workspaceId && <Button size="sm" variant="outline" onClick={() => setRefresh((value) => value + 1)}>Retry</Button>}</div>
      : !data || !workspace ? <div className="panel p-6 text-sm text-subtle"><strong className="text-foreground">Workspace data is not connected</strong><p className="mt-1">Connect Supabase and sign in to load your saved workspace activity.</p></div>
      : <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map(({ label, value, icon: Icon, tone }) => <section key={label} className="panel panel-hover px-5 py-4">
            <div className="flex items-center justify-between gap-3"><p className="text-sm font-medium text-subtle">{label}</p><span className={`grid size-10 shrink-0 place-items-center rounded-xl ${tone}`}><Icon size={18}/></span></div>
            <p className="mt-2 text-[32px] font-semibold leading-tight tracking-tight tabular-nums">{value?.toLocaleString() ?? "—"}</p>
          </section>)}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <DashboardPanel title="Recent conversations" href="/conversations" link="All conversations">
            {data.recent_conversations.length ? <ul>{data.recent_conversations.map((item) => <li key={item.id}><Link href={`/conversations?id=${encodeURIComponent(item.id)}`} className="flex items-center gap-3 rounded-xl p-2.5 hover:bg-muted">
              <MessageSquare size={18} className="shrink-0 text-secondary"/><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{item.title}</span><span className="block text-[13px] text-quiet">Updated {time(item.updated_at)}</span></span><ArrowRight size={16} className="text-quiet"/>
            </Link></li>)}</ul> : <div className="rounded-xl border border-dashed border-border p-5 text-sm text-quiet"><MessageSquare size={19} className="mb-2 text-secondary"/>No saved conversations</div>}
          </DashboardPanel>
          <DashboardPanel title="Recent tasks" href="/executions" link="Execution center">
            {data.recent_tasks.length ? <ul>{data.recent_tasks.map((task) => <li key={task.id}><Link href={`/tasks/${task.id}`} className="flex items-center gap-3 rounded-xl p-2.5 hover:bg-muted">
              <Target size={18} className="shrink-0 text-brand"/><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{task.objective}</span><span className="block text-[13px] text-quiet">Created {time(task.created_at)}</span></span><Status value={task.status}/>
            </Link></li>)}</ul> : <div className="rounded-xl border border-dashed border-border p-5 text-sm text-quiet"><Target size={19} className="mb-2 text-brand"/>No tracked tasks</div>}
          </DashboardPanel>
          <DashboardPanel title="Agent activity" href="/agents" link="AgentOS">
            {agentOverview?.recent_activity.length ? <ul>{agentOverview.recent_activity.slice(0, 4).map((run) => <li key={run.id} className="flex items-center gap-3 rounded-xl p-2.5">
              <Activity size={18} className="shrink-0 text-accent"/><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{run.agent_name}</span><span className="block truncate text-[13px] text-quiet">{time(run.created_at)}{run.model && ` · ${run.model}`}</span></span><Status value={run.status}/>
            </li>)}</ul> : <p className="rounded-xl border border-dashed border-border p-5 text-sm text-quiet">{agentOverview ? "No recent agent executions" : "Agent activity is unavailable"}</p>}
          </DashboardPanel>
          <DashboardPanel title="Usage" href="/analytics" link="Analytics">
            <div className="flex items-start gap-3 rounded-xl bg-muted/65 p-4"><Network size={19} className="mt-0.5 shrink-0 text-brand"/><div className="min-w-0">
              <p className="text-[21px] font-semibold tracking-tight tabular-nums">{tokenCount?.toLocaleString() ?? "Not collected"}</p>
              <p className="text-[13px] text-quiet">{usage?.metered_requests ? "Recorded tokens · last 30 days" : "Recorded provider token counts"}</p>
              {models.length > 0 && <p className="mt-2 break-words text-[13px] text-subtle">{models.slice(0, 3).join(" · ")}</p>}
              {estimatedCost != null && <p className="mt-1 text-[13px] text-subtle">Estimated {new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(estimatedCost)}</p>}
            </div></div>
          </DashboardPanel>
        </div>
      </>}
    </div>
  </div>;
}
