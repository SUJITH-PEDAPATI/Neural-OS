"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, ArrowDownToLine, BarChart3, Clock3, LoaderCircle, RefreshCw } from "lucide-react";
import { useWorkspace } from "@/components/workspace-provider";
import { ApiError, api, downloadAnalyticsCsv, type AnalyticsSnapshot } from "@/lib/api";
import { Button } from "@/components/ui/button";

type Period = "24h" | "7d" | "30d" | "90d" | "custom";
type ExportType = "executions" | "agents" | "models" | "usage";

function getRange(period: Period, customStart: string, customEnd: string) {
  const end = new Date();
  if (period === "custom" && customStart && customEnd) {
    return { start: new Date(`${customStart}T00:00:00.000Z`), end: new Date(new Date(`${customEnd}T00:00:00.000Z`).getTime() + 86400000) };
  }
  const start = new Date(end);
  start.setTime(start.getTime() - (period === "24h" ? 86400000 : period === "7d" ? 7 : period === "90d" ? 90 : 30) * 86400000);
  return { start, end };
}

function number(value: number | null | undefined) { return value == null ? "—" : value.toLocaleString(); }
function duration(value: number | null) { return value == null ? "—" : value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`; }
function percent(value: number | null) { return value == null ? "—" : `${(value * 100).toFixed(1)}%`; }
function dateLabel(value: string) { return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }); }

function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return <article className="rounded-xl border border-border bg-muted p-4"><div className="text-[13px] text-quiet">{label}</div><div className="mt-2 text-2xl font-semibold tracking-tight text-foreground">{value}</div>{detail && <div className="mt-1 text-[13px] text-quiet">{detail}</div>}</article>;
}

function BarChart({ title, rows, valueKeys, format = number }: { title: string; rows: { day: string; [key: string]: number | string }[]; valueKeys: { key: string; label: string; className: string }[]; format?: (value: number) => string }) {
  const maximum = Math.max(0, ...rows.flatMap((row) => valueKeys.map(({ key }) => Number(row[key] ?? 0))));
  return <section className="rounded-xl border border-border bg-muted p-4" aria-label={title}>
    <h3 className="text-[13px] font-semibold text-subtle">{title}</h3>
    {rows.length === 0 || maximum === 0 ? <p className="mb-0 mt-8 py-5 text-center text-[13px] text-quiet">No recorded data in this period.</p> : <>
      <div className="mt-5 flex h-36 items-end gap-1.5 border-b border-border px-1" role="img" aria-label={`${title}, ${rows.length} daily data points`}>
        {rows.map((row) => <div key={row.day} title={`${dateLabel(row.day)}: ${valueKeys.map(({ key, label }) => `${label} ${format(Number(row[key] ?? 0))}`).join(", ")}`} className="flex h-full min-w-0 flex-1 items-end justify-center gap-0.5">
          {valueKeys.map(({ key, className }) => { const value = Number(row[key] ?? 0); return <div key={key} className={`analytics-bar w-full max-w-5 rounded-t-sm ${className}`} style={{ height: `${Math.max(value > 0 ? 3 : 0, value / maximum * 100)}%` }} />; })}
        </div>)}
      </div>
      <div className="mt-2 flex justify-between text-[13px] text-quiet"><span>{dateLabel(rows[0].day)}</span><span>{dateLabel(rows[rows.length - 1].day)}</span></div>
      <div className="mt-3 flex flex-wrap gap-3">{valueKeys.map((item) => <span key={item.key} className="flex items-center gap-1.5 text-[13px] text-quiet"><i className={`h-2 w-2 rounded-sm ${item.className}`}/>{item.label}</span>)}</div>
    </>}
  </section>;
}

export default function AnalyticsPage() {
  const { workspace, loading: workspaceLoading } = useWorkspace();
  const [period, setPeriod] = useState<Period>("7d");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [executionType, setExecutionType] = useState("");
  const [agentId, setAgentId] = useState("");
  const [model, setModel] = useState("");
  const [exportType, setExportType] = useState<ExportType>("executions");
  const [snapshot, setSnapshot] = useState<AnalyticsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const range = useMemo(() => getRange(period, customStart, customEnd), [period, customStart, customEnd]);

  useEffect(() => {
    if (workspaceLoading) return;
    if (!workspace) { setLoading(false); return; }
    if (period === "custom" && (!customStart || !customEnd)) { setLoading(false); return; }
    let active = true;
    setLoading(true); setError("");
    api.analytics(workspace.id, range.start.toISOString(), range.end.toISOString(), { execution_type: executionType, agent_id: agentId, model })
      .then((data) => { if (active) setSnapshot(data); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof ApiError ? cause.message : cause instanceof Error ? cause.message : "Could not load analytics."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspace, workspaceLoading, period, customStart, customEnd, range, executionType, agentId, model]);

  async function exportData() {
    if (!workspace) return;
    setExporting(true); setExportError("");
    try { await downloadAnalyticsCsv(workspace.id, range.start.toISOString(), range.end.toISOString(), exportType); }
    catch (cause) { setExportError(cause instanceof Error ? cause.message : "CSV export failed."); }
    finally { setExporting(false); }
  }

  const overview = snapshot?.overview;
  const rateDetail = overview?.terminal_executions ? `${number(overview.successful_executions)} of ${number(overview.terminal_executions)} terminal executions` : "No terminal executions";
  const tokensDetail = overview?.metered_requests ? `${number(overview.metered_requests)} metered requests · ${overview.token_data_status === "partial" ? "some records lack usage" : "provider reported"}` : "Provider token usage unavailable";
  const tokenValue = overview?.metered_requests ? `${number(overview.input_tokens)} + ${number(overview.output_tokens)}` : "Unavailable";
  const dailyTokens = snapshot?.usage.daily ?? [];

  return <div className="mx-auto max-w-7xl space-y-6 px-4 py-7 md:px-8">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[.2em] text-brand"><BarChart3 size={14}/> Intelligence Analytics</div><h1 className="mt-2 font-semibold tracking-tight">Workspace activity, from recorded data</h1><p className="mt-2 text-sm text-quiet">Aggregated from execution, agent, workflow, conversation, and provider usage records.</p></div><div className="flex items-center gap-2"><select aria-label="Export dataset" value={exportType} onChange={(event) => setExportType(event.target.value as ExportType)} className="h-9 rounded-lg border border-border bg-elevated px-2 text-[13px] text-subtle">{([["executions","Execution history"],["agents","Agent performance"],["models","Model usage"],["usage","Token consumption"]] as const).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select><Button variant="outline" size="sm" onClick={() => void exportData()} disabled={!workspace || exporting || loading}>{exporting ? <LoaderCircle size={14} className="animate-spin"/> : <ArrowDownToLine size={14}/>}Export CSV</Button></div></div>

    <section className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-muted p-4" aria-label="Analytics filters"><label className="text-[13px] text-quiet">Date range<select aria-label="Date range" value={period} onChange={(event) => setPeriod(event.target.value as Period)} className="mt-1 block h-9 rounded-lg border border-border bg-elevated px-2 text-[13px] text-subtle"><option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option><option value="custom">Custom range (UTC)</option></select></label>
      {period === "custom" && <><label className="text-[13px] text-quiet">Start date<input aria-label="Start date" type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} className="mt-1 block h-9 rounded-lg border border-border bg-elevated px-2 text-[13px] text-subtle"/></label><label className="text-[13px] text-quiet">End date<input aria-label="End date" type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} className="mt-1 block h-9 rounded-lg border border-border bg-elevated px-2 text-[13px] text-subtle"/></label></>}
      <label className="text-[13px] text-quiet">Execution type<select aria-label="Execution type filter" value={executionType} onChange={(event) => setExecutionType(event.target.value)} className="mt-1 block h-9 rounded-lg border border-border bg-elevated px-2 text-[13px] text-subtle"><option value="">All types</option>{["chat","agent","intelligence","workflow","tool"].map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      <label className="text-[13px] text-quiet">Agent<select aria-label="Agent filter" value={agentId} onChange={(event) => setAgentId(event.target.value)} className="mt-1 block h-9 max-w-48 rounded-lg border border-border bg-elevated px-2 text-[13px] text-subtle"><option value="">All agents</option>{snapshot?.agents.filter((item) => item.agent_id).map((item) => <option key={item.agent_id} value={item.agent_id ?? ""}>{item.name}</option>)}</select></label>
      <label className="text-[13px] text-quiet">Model<select aria-label="Model filter" value={model} onChange={(event) => setModel(event.target.value)} className="mt-1 block h-9 max-w-48 rounded-lg border border-border bg-elevated px-2 text-[13px] text-subtle"><option value="">All models</option>{snapshot?.models.map((item) => <option key={item.model} value={item.model}>{item.model}</option>)}</select></label>
      {loading && <span className="ml-auto flex items-center gap-2 pb-2 text-[13px] text-quiet" role="status"><LoaderCircle size={13} className="animate-spin"/>Updating…</span>}
    </section>

    {error ? <div role="alert" className="flex items-start gap-3 rounded-xl border border-danger/15 bg-danger/[.04] p-4 text-[13px] leading-relaxed text-danger"><AlertCircle size={16} className="mt-0.5 shrink-0"/><div><div className="font-medium">Analytics could not be loaded</div><p className="mb-0 mt-1">{error}</p><p className="mb-0 mt-1 text-danger">Confirm that the Day 8 analytics migration is applied and the signed-in user has workspace access.</p></div></div>
      : !workspace && !workspaceLoading ? <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-quiet">Sign in and select a workspace to see analytics.</div>
      : <>
        {overview && <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5"><Metric label="Executions" value={number(overview.total_executions)} detail={`${number(overview.retry_attempts)} retry attempts counted separately`}/><Metric label="Success rate" value={percent(overview.success_rate)} detail={rateDetail}/><Metric label="Average duration" value={duration(overview.average_duration_ms)} detail="Terminal lifecycle records"/><Metric label="Input + output tokens" value={tokenValue} detail={tokensDetail}/><Metric label="Estimated API cost" value={overview.estimated_cost == null ? "Not configured" : `$${overview.estimated_cost.toFixed(4)}`} detail="No configured pricing source"/></div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6"><Metric label="Failed executions" value={number(overview.failed_executions)} detail={`${percent(overview.failure_rate)} of terminal executions`}/><Metric label="Timed out" value={number(overview.timed_out_executions)}/><Metric label="Cancelled" value={number(overview.cancelled_executions)}/><Metric label="Active" value={number(overview.active_executions)}/><Metric label="Conversations" value={number(overview.conversations)} detail="Created during selected range"/><Metric label="Agent · workflow runs" value={`${number(overview.agent_executions)} · ${number(overview.workflow_runs)}`} detail="Separate record types"/></div>
        </>}

        <div className="grid gap-4 lg:grid-cols-2"><BarChart title="Execution volume by day" rows={(snapshot?.executions.daily ?? []).map((row) => ({ ...row, day: row.day }))} valueKeys={[{ key: "completed", label: "Completed", className: "bg-success/70" },{ key: "failed", label: "Failed", className: "bg-danger/70" },{ key: "timed_out", label: "Timed out", className: "bg-warning/70" },{ key: "cancelled", label: "Cancelled", className: "bg-quiet/50" }]} /><BarChart title="Token usage by day" rows={dailyTokens.map((row) => ({ ...row, day: row.day }))} valueKeys={[{ key: "input_tokens", label: "Input", className: "bg-accent/70" },{ key: "output_tokens", label: "Output", className: "bg-primary/75" }]} /></div>

        <section className="rounded-xl border border-border bg-muted p-4" aria-label="Execution count by type"><h2 className="section-title">Execution count by type</h2>{snapshot?.executions.by_type.length ? <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">{snapshot.executions.by_type.map((item) => <div key={item.name} className="flex items-center justify-between rounded-lg bg-muted px-3 py-2 text-[13px]"><span className="capitalize text-subtle">{item.name}</span><span className="font-medium text-foreground">{number(item.count)}</span></div>)}</div> : <p className="mb-0 mt-3 text-[13px] text-quiet">No execution records for this period.</p>}</section>

        <div className="grid gap-4 xl:grid-cols-2"><section className="overflow-hidden rounded-xl border border-border bg-muted"><div className="border-b border-border px-4 py-3"><h2 className="section-title">Agent performance</h2><p className="mb-0 mt-1 text-[13px] text-quiet">Agent success and failure rates use terminal runs. Fewer than 5 runs means limited history.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-[13px]"><thead className="text-quiet"><tr>{["Agent","Runs","Success","Failure","Avg latency","Input / output tokens","History"].map((label) => <th key={label} className="px-3 py-2 font-medium">{label}</th>)}</tr></thead><tbody>{snapshot?.agents.map((agent) => <tr key={`${agent.agent_id}-${agent.name}`} className="border-t border-border text-subtle"><td className="px-3 py-2.5">{agent.name}</td><td className="px-3 py-2.5">{number(agent.executions)}</td><td className="px-3 py-2.5">{percent(agent.terminal_executions ? agent.successful / agent.terminal_executions : null)}</td><td className="px-3 py-2.5">{percent(agent.terminal_executions ? agent.failed / agent.terminal_executions : null)}</td><td className="px-3 py-2.5">{duration(agent.average_latency_ms)}</td><td className="px-3 py-2.5">{agent.metered_executions ? `${number(agent.input_tokens)} / ${number(agent.output_tokens)}` : "Unavailable"}</td><td className="px-3 py-2.5">{agent.executions < 5 ? "Limited history" : "Recorded"}</td></tr>)}</tbody></table>{(!snapshot?.agents.length) && <p className="p-5 text-center text-[13px] text-quiet">No agent execution records for this period.</p>}</div></section>
          <section className="overflow-hidden rounded-xl border border-border bg-muted"><div className="border-b border-border px-4 py-3"><h2 className="section-title">Workflow performance</h2></div><div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-[13px]"><thead className="text-quiet"><tr>{["Workflow","Runs","Successful","Failed","Cancelled","Avg duration"].map((label) => <th key={label} className="px-3 py-2 font-medium">{label}</th>)}</tr></thead><tbody>{snapshot?.workflows.items.map((workflow) => <tr key={workflow.workflow_id} className="border-t border-border text-subtle"><td className="max-w-48 truncate px-3 py-2.5">{workflow.name}</td><td className="px-3 py-2.5">{number(workflow.runs)}</td><td className="px-3 py-2.5">{number(workflow.successful)}</td><td className="px-3 py-2.5">{number(workflow.failed)}</td><td className="px-3 py-2.5">{number(workflow.cancelled)}</td><td className="px-3 py-2.5">{duration(workflow.average_duration_ms)}</td></tr>)}</tbody></table>{(!snapshot?.workflows.items.length) && <p className="p-5 text-center text-[13px] text-quiet">No workflow runs for this period.</p>}</div></section></div>

        <section className="overflow-hidden rounded-xl border border-border bg-muted"><div className="border-b border-border px-4 py-3"><h2 className="section-title">Model usage</h2><p className="mb-0 mt-1 text-[13px] text-quiet">Token sums include only provider reported values. Pricing is not configured.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[660px] text-left text-[13px]"><thead className="text-quiet"><tr>{["Model","Requests","Input tokens","Output tokens","Avg latency","Errors · rate"].map((label) => <th key={label} className="px-3 py-2 font-medium">{label}</th>)}</tr></thead><tbody>{snapshot?.models.map((item) => <tr key={item.model} className="border-t border-border text-subtle"><td className="px-3 py-2.5">{item.model}</td><td className="px-3 py-2.5">{number(item.requests)}</td><td className="px-3 py-2.5">{item.metered_requests ? number(item.input_tokens) : "Unavailable"}</td><td className="px-3 py-2.5">{item.metered_requests ? number(item.output_tokens) : "Unavailable"}</td><td className="px-3 py-2.5">{duration(item.average_latency_ms)}</td><td className="px-3 py-2.5">{number(item.failed)} · {percent(item.requests ? item.failed / item.requests : null)}</td></tr>)}</tbody></table>{(!snapshot?.models.length) && <p className="p-5 text-center text-[13px] text-quiet">No model usage records for this period.</p>}</div></section>

        <section className="overflow-hidden rounded-xl border border-border bg-muted"><div className="border-b border-border px-4 py-3"><h2 className="section-title">Recent execution activity</h2><p className="mb-0 mt-1 text-[13px] text-quiet">Lifecycle root executions; retries are reported separately.</p></div>{snapshot?.recent.length ? <div className="divide-y divide-border">{snapshot.recent.map((item) => <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]"><span className="min-w-20 rounded-full bg-muted px-2 py-1 text-center text-[13px] uppercase text-subtle">{item.status}</span><span className="font-medium text-subtle">{item.type}</span><code className="min-w-0 flex-1 truncate text-[13px] text-quiet">{item.id}</code><span className="flex items-center gap-1 text-quiet"><Clock3 size={12}/>{duration(item.duration_ms)}</span><time className="text-quiet">{new Date(item.created_at).toLocaleString()}</time></div>)}</div> : <p className="p-5 text-center text-[13px] text-quiet">No executions recorded for this period.</p>}</section>
        {exportError && <p role="alert" className="text-[13px] text-danger">{exportError}</p>}
      </>}
    {snapshot && !loading && <div className="flex items-center gap-2 text-[13px] text-quiet"><RefreshCw size={11}/> Aggregated in the database · dates use UTC boundaries · no pricing source is configured</div>}
  </div>;
}
