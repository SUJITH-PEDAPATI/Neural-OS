"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, ArrowUpRight, Ban, Check, CircleAlert, Clock3, Play, RefreshCw, ShieldCheck, X, type LucideIcon } from "lucide-react";
import { useWorkspace } from "@/components/workspace-provider";
import { ApiError, api, type EngineEvent, type EngineExecution, type ExecutionApproval, type ExecutionSummary } from "@/lib/api";
import { apiUrl } from "@/lib/config";
import { createClient } from "@/lib/supabase/client";

const terminal = new Set(["completed", "failed", "cancelled", "timed_out"]);
const statusClass: Record<string, string> = {
  completed: "border-success/20 bg-success/[.06] text-success",
  failed: "border-danger/20 bg-danger/[.06] text-danger",
  timed_out: "border-danger/20 bg-danger/[.06] text-danger",
  cancelled: "border-border bg-muted text-quiet",
  running: "border-accent/20 bg-accent/[.06] text-accent",
  waiting_for_approval: "border-warning/20 bg-warning/[.06] text-warning",
};
const showDate = (value?: string | null) => value ? new Date(value).toLocaleString() : "Waiting to start";

export default function ExecutionControlCenter() {
  const { workspace, loading: workspaceLoading } = useWorkspace();
  const [records, setRecords] = useState<EngineExecution[]>([]);
  const [approvals, setApprovals] = useState<ExecutionApproval[]>([]);
  const [summary, setSummary] = useState<ExecutionSummary | null>(null);
  const [selected, setSelected] = useState<EngineExecution | null>(null);
  const [events, setEvents] = useState<EngineEvent[]>([]);
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("desc");
  const [pageOffset, setPageOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [objective, setObjective] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [live, setLive] = useState(false);

  const refresh = useCallback(async () => {
    if (!workspace?.id) return;
    const selectedStatus = filter === "all" ? undefined : filter;
    const [rows, pending, totals] = await Promise.all([api.engineExecutions(workspace.id, selectedStatus, pageOffset, search, sort), api.approvals(workspace.id, "pending"), api.engineExecutionSummary(workspace.id, selectedStatus, search)]);
    setRecords(rows); setApprovals(pending); setSummary(totals);
    setSelected((current) => current ? rows.find((row) => row.id === current.id) ?? current : null);
  }, [workspace?.id, pageOffset, filter, search, sort]);

  useEffect(() => {
    if (!workspace || workspaceLoading) return;
    let alive = true;
    const load = async () => { try { await refresh(); if (alive) setError(""); } catch (cause) { if (alive) setError(cause instanceof ApiError ? cause.message : "Execution records could not be loaded."); } };
    void load();
    const timer = window.setInterval(() => { if (alive) void load(); }, 4000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [refresh, workspace, workspaceLoading]);

  useEffect(() => {
    if (!selected) { setEvents([]); setLive(false); return; }
    let alive = true;
    let finished = terminal.has(selected.status);
    let lastSeq = 0;
    let socket: WebSocket | null = null;
    let reconnect: number | undefined;
    let poll: number | undefined;
    const seen = new Set<string>();
    const merge = (rows: EngineEvent[]) => setEvents((old) => {
      const merged = new Map(old.map((item) => [item.id, item]));
      rows.forEach((item) => merged.set(item.id, item));
      return [...merged.values()].sort((a, b) => a.sequence_number - b.sequence_number);
    });
    const load = async () => {
      try {
        const rows = await api.executionEvents(selected.id, lastSeq);
        if (alive && rows.length) {
          merge(rows);
          rows.forEach((row) => { seen.add(row.id); lastSeq = Math.max(lastSeq, row.sequence_number); });
        }
      } catch { /* polling reconnects after transient API errors */ }
    };
    void load();
    const client = createClient();
    const scheduleReconnect = () => {
      if (alive && !finished) reconnect = window.setTimeout(() => void connect(), 1800);
    };
    const connect = async () => {
      if (!alive || finished || !client) return;
      try {
        const { data: { session } } = await client.auth.getSession();
        if (!alive || finished || !session?.access_token) return;
        const { ticket } = await api.executionSocketTicket(selected.id);
        if (!alive || finished) return;
        const url = new URL(`${apiUrl.replace(/^http/, "ws").replace(/\/$/, "")}/api/v1/ws/executions/${selected.id}`);
        url.searchParams.set("ticket", ticket);
        url.searchParams.set("after", String(lastSeq));
        socket = new WebSocket(url);
        socket.onopen = () => { if (alive) setLive(true); };
        socket.onmessage = (message) => {
          try {
            const event = JSON.parse(message.data) as EngineEvent & { execution?: EngineExecution };
            if (event.event_type === "execution.snapshot" && event.execution && terminal.has(event.execution.status)) {
              finished = true;
              if (poll) { window.clearInterval(poll); poll = undefined; }
            }
            if (event.id && !seen.has(event.id)) {
              seen.add(event.id);
              if (typeof event.sequence_number === "number") lastSeq = Math.max(lastSeq, event.sequence_number);
              merge([event]);
            }
            void refresh();
          } catch { /* ignore malformed frames */ }
        };
        socket.onclose = () => { if (alive) { setLive(false); scheduleReconnect(); } };
        socket.onerror = () => socket?.close();
      } catch {
        if (alive) { setLive(false); scheduleReconnect(); }
      }
    };
    void connect();
    if (!finished) poll = window.setInterval(() => void load(), 5000);
    return () => { alive = false; if (reconnect) window.clearTimeout(reconnect); if (poll) window.clearInterval(poll); socket?.close(); };
    // Reconnect only when the selected execution changes; event state is read from the server on reconnect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const counts = summary ?? { active: 0, queued: 0, completed: 0, failed: 0, workspace_id: workspace?.id ?? "" };
  const visible = records.filter((row) => (filter === "all" || row.status === filter) && `${row.id} ${row.execution_type} ${row.task_id ?? ""} ${row.status}`.toLowerCase().includes(search.toLowerCase()));

  async function start() {
    if (!workspace || !objective.trim()) return;
    setSubmitting(true); setError(""); setNotice("");
    try { const row = await api.createEngineExecution({ workspace_id: workspace.id, execution_type: "intelligence", objective: objective.trim(), max_retries: 1 }); setObjective(""); setSelected(row); setNotice("Execution queued."); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Execution could not be queued."); }
    finally { setSubmitting(false); }
  }
  async function cancel(row: EngineExecution) {
    setBusyId(row.id); setError("");
    try { await api.cancelEngineExecution(row.id, "Cancelled from Execution Control Center."); setNotice("Cancellation requested. Provider requests stop on a best effort basis."); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Cancellation failed."); }
    finally { setBusyId(""); }
  }
  async function retry(row: EngineExecution) {
    setBusyId(row.id); setError("");
    try { const next = await api.retryEngineExecution(row.id); setSelected(next); setNotice("A retry was queued."); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Retry failed."); }
    finally { setBusyId(""); }
  }
  async function decide(approval: ExecutionApproval, decision: "approve" | "reject") {
    if (decision === "approve" && ["high", "critical"].includes(approval.risk_level) && !window.confirm(`Approve ${approval.action}? Review: ${approval.description}`)) return;
    setBusyId(approval.id); setError("");
    try { await api.decideApproval(approval.id, decision); setNotice(`Approval ${decision === "approve" ? "granted" : "rejected"}.`); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Approval decision failed."); }
    finally { setBusyId(""); }
  }
  async function openApprovalExecution(id: string) {
    try { setSelected(await api.engineExecution(id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Execution details could not be loaded."); }
  }

  return <div className="shell-grid min-h-[calc(100vh-66px)] px-5 py-8 md:px-8 md:py-10"><div className="mx-auto w-full max-w-7xl">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><div className="flex items-center gap-2 text-[13px] tracking-[.2em] text-brand"><Activity size={13}/> EXECUTION ENGINE</div><h1 className="mt-2 font-semibold">Control Center</h1><p className="mb-0 mt-1 text-[13px] text-quiet">Durable lifecycle records, replayable events, and approval decisions.</p></div><button onClick={() => void refresh()} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-[13px] text-subtle hover:bg-muted"><RefreshCw size={13}/>Refresh</button></div>
    {error && <div role="alert" className="mt-5 rounded-xl border border-danger/15 bg-danger/[.04] p-3 text-[13px] text-danger">{error}</div>}{notice && <div role="status" className="mt-5 rounded-xl border border-success/15 bg-success/[.04] p-3 text-[13px] text-success">{notice}</div>}
    <section className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{([{ label: "Active", value: counts.active, Icon: Activity }, { label: "Queued", value: counts.queued, Icon: Clock3 }, { label: "Completed", value: counts.completed, Icon: Check }, { label: "Failed", value: counts.failed, Icon: CircleAlert }] satisfies { label: string; value: number; Icon: LucideIcon }[]).map(({ label, value, Icon }) => <div key={label} className="rounded-xl border border-border bg-surface/90 p-4"><div className="flex items-center justify-between text-[13px] uppercase tracking-wider text-quiet"><span>{label}</span><Icon size={14}/></div><div className="mt-3 text-2xl font-semibold">{value}</div></div>)}</section>
    <section className="mt-5 panel p-4 md:p-5"><div className="flex items-center gap-2 text-[13px] font-semibold"><Play size={14} className="text-brand"/>Start a multi-agent execution</div><div className="mt-3 flex flex-col gap-2 sm:flex-row"><textarea value={objective} onChange={(event) => setObjective(event.target.value)} maxLength={12000} rows={2} placeholder="Describe the objective to delegate…" className="min-h-14 flex-1 resize-y rounded-xl border border-border bg-background px-3 py-2 text-[13px] text-foreground outline-none placeholder:text-quiet focus:border-primary/30"/><button disabled={submitting || !objective.trim()} onClick={() => void start()} className="inline-flex h-10 shrink-0 items-center justify-center gap-2 self-end rounded-xl border border-primary/20 bg-primary/[.08] px-4 text-[13px] text-brand disabled:opacity-40"><Play size={13}/>{submitting ? "Queueing…" : "Queue execution"}</button></div></section>
    {approvals.length > 0 && <section className="mt-5 rounded-2xl border border-warning/15 bg-warning/[.025] p-4 md:p-5"><div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-warning"><ShieldCheck size={14}/>Approval inbox <span className="rounded-full bg-warning/10 px-2 py-0.5 text-[13px]">{approvals.length}</span></div><div className="grid gap-3 lg:grid-cols-2">{approvals.map((approval) => <article key={approval.id} className="rounded-xl border border-border bg-background p-3"><div className="flex items-start justify-between gap-3"><div><div className="text-[13px] font-medium">{approval.action}</div><p className="mb-0 mt-1 text-[13px] leading-relaxed text-subtle">{approval.description}</p><p className="mb-0 mt-1 text-[13px] text-quiet">Requested by {approval.requested_by} · {new Date(approval.requested_at).toLocaleString()} · expires {new Date(approval.expires_at).toLocaleString()}</p></div><span className="rounded-md border border-warning/15 px-2 py-1 text-[13px] uppercase text-warning">{approval.risk_level}</span></div>{approval.input_summary && <p className="mb-0 mt-2 text-[13px] text-quiet">{approval.input_summary}</p>}<div className="mt-3 flex gap-2"><button disabled={busyId === approval.id} onClick={() => void decide(approval, "approve")} className="inline-flex items-center gap-1 rounded-lg border border-success/15 px-3 py-1.5 text-[13px] text-success disabled:opacity-40"><Check size={12}/>Approve</button><button disabled={busyId === approval.id} onClick={() => void decide(approval, "reject")} className="inline-flex items-center gap-1 rounded-lg border border-danger/15 px-3 py-1.5 text-[13px] text-danger disabled:opacity-40"><X size={12}/>Reject</button><button onClick={() => void openApprovalExecution(approval.execution_id)} className="ml-auto inline-flex items-center gap-1 text-[13px] text-quiet">Execution <ArrowUpRight size={11}/></button></div></article>)}</div></section>}
    <section className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,.8fr)]"><div className="min-w-0 panel p-4 md:p-5"><div className="flex flex-wrap items-center gap-2"><h2 className="mr-auto section-title">Executions</h2><input aria-label="Search executions" value={search} onChange={(event) => { setPageOffset(0); setSearch(event.target.value); }} placeholder="Search" className="h-8 w-40 rounded-lg border border-border bg-background px-2 text-[13px] outline-none"/><select aria-label="Filter status" value={filter} onChange={(event) => { setPageOffset(0); setFilter(event.target.value); }} className="h-8 rounded-lg border border-border bg-elevated px-2 text-[13px]"><option value="all">All statuses</option>{["queued", "running", "waiting_for_approval", "completed", "failed", "cancelled", "timed_out"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select><select aria-label="Sort executions" value={sort} onChange={(event) => { setPageOffset(0); setSort(event.target.value); }} className="h-8 rounded-lg border border-border bg-elevated px-2 text-[13px]"><option value="desc">Newest first</option><option value="asc">Oldest first</option></select></div><div className="mt-3 divide-y divide-border">{visible.length ? visible.map((row) => <button key={row.id} onClick={() => setSelected(row)} className={`flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-muted ${selected?.id === row.id ? "bg-muted" : ""}`}><span className={`h-2 w-2 shrink-0 rounded-full ${row.status === "completed" ? "bg-success" : row.status === "failed" || row.status === "timed_out" ? "bg-danger" : row.status === "running" ? "animate-pulse bg-accent" : "bg-muted"}`}/><span className="min-w-0 flex-1"><span className="flex items-center gap-2 text-[13px] font-medium capitalize">{row.execution_type}<span className={`rounded-md border px-1.5 py-0.5 text-[8px] uppercase ${statusClass[row.status] ?? "border-border text-quiet"}`}>{row.status.replaceAll("_", " ")}</span></span><span className="mt-1 block truncate font-mono text-[13px] text-quiet">{row.id}</span></span><span className="hidden text-right text-[13px] text-quiet md:block">{showDate(row.started_at ?? row.created_at)}<br/>{row.duration_ms != null ? `${(row.duration_ms / 1000).toFixed(1)}s` : "—"}</span></button>) : <div className="py-10 text-center text-[13px] text-quiet">{workspaceLoading ? "Loading workspace…" : "No executions recorded in this workspace."}</div>}</div></div>
      <div className="min-w-0 panel p-4 md:p-5">{selected ? <><div className="flex items-start justify-between gap-3"><div><div className="text-[13px] tracking-widest text-brand">EXECUTION DETAIL</div><h2 className="mt-1 break-all font-mono text-[13px] text-subtle">{selected.id}</h2></div><span className={`rounded-md border px-2 py-1 text-[13px] uppercase ${statusClass[selected.status] ?? "border-border text-quiet"}`}>{selected.status.replaceAll("_", " ")}</span></div><div className="mt-4 grid grid-cols-2 gap-2 text-[13px] text-quiet"><div className="rounded-lg border border-border p-2">Type <strong className="ml-1 capitalize text-subtle">{selected.execution_type}</strong></div><div className="rounded-lg border border-border p-2">Duration <strong className="ml-1 text-subtle">{selected.duration_ms != null ? `${(selected.duration_ms / 1000).toFixed(1)}s` : "—"}</strong></div><div className="rounded-lg border border-border p-2">Started <strong className="mt-1 block font-normal text-subtle">{showDate(selected.started_at)}</strong></div><div className="rounded-lg border border-border p-2">Retries <strong className="ml-1 text-subtle">{selected.retry_count}/{selected.max_retries}</strong></div></div>{selected.task_id && <Link href={`/tasks/${selected.task_id}`} className="mt-3 inline-flex items-center gap-1 text-[13px] text-brand">Open task <ArrowUpRight size={12}/></Link>}{selected.agent_execution_id && <div className="mt-2 break-all font-mono text-[13px] text-quiet">Agent run {selected.agent_execution_id}</div>}{selected.workflow_run_id && typeof selected.request.workflow_id === "string" && <Link href={`/workflows/${selected.request.workflow_id}`} className="mt-2 inline-flex items-center gap-1 text-[13px] text-brand">Workflow run {selected.workflow_run_id} <ArrowUpRight size={12}/></Link>}{selected.error_message && <p className="mb-0 mt-3 rounded-lg border border-danger/10 bg-danger/[.03] p-2 text-[13px] text-danger">{selected.error_message}</p>}{selected.result && <details className="mt-3"><summary className="cursor-pointer text-[13px] text-subtle">Inspect result</summary><pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-background p-2 text-[13px] text-subtle">{JSON.stringify(selected.result, null, 2)}</pre></details>}<div className="mt-4 flex flex-wrap gap-2">{!terminal.has(selected.status) && <button disabled={busyId === selected.id} onClick={() => void cancel(selected)} className="inline-flex items-center gap-1 rounded-lg border border-danger/15 px-2.5 py-1.5 text-[13px] text-danger disabled:opacity-40"><Ban size={12}/>Cancel</button>}{["failed", "timed_out"].includes(selected.status) && ["intelligence", "tool"].includes(selected.execution_type) && <button disabled={busyId === selected.id} onClick={() => void retry(selected)} className="inline-flex items-center gap-1 rounded-lg border border-primary/15 px-2.5 py-1.5 text-[13px] text-brand disabled:opacity-40"><RefreshCw size={12}/>Retry</button>}<span className="ml-auto self-center text-[13px] text-quiet">{live ? "● Live" : "◌ Reconnecting / polling"}</span></div><h3 className="mt-5 border-t border-border pt-4 text-[13px] font-semibold">Execution timeline</h3><div className="mt-2 max-h-64 space-y-2 overflow-auto">{events.length ? events.map((event) => <div key={event.id} className="flex gap-2 text-[13px]"><time className="w-16 shrink-0 text-quiet">{new Date(event.created_at).toLocaleTimeString()}</time><span className="min-w-0 flex-1"><strong className="font-medium text-accent">{event.event_type}</strong><span className="ml-2 break-words text-quiet">{JSON.stringify(event.payload)}</span></span></div>) : <p className="mb-0 text-[13px] text-quiet">Waiting for persisted events…</p>}</div></> : <div className="flex min-h-52 items-center justify-center text-[13px] text-quiet">Select an execution to inspect status and events.</div>}</div>
    </section>
    <div className="mt-3 flex items-center justify-end gap-2 text-[13px] text-quiet"><button disabled={pageOffset === 0} onClick={() => setPageOffset(Math.max(0, pageOffset - 50))} className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-30">Previous</button><span>{pageOffset + 1}–{Math.min(pageOffset + records.length, summary?.filtered_total ?? 0)} of {summary?.filtered_total ?? 0}</span><button disabled={pageOffset + records.length >= (summary?.filtered_total ?? 0) || records.length === 0} onClick={() => setPageOffset(pageOffset + 50)} className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-30">Next</button></div>
  </div></div>;
}
