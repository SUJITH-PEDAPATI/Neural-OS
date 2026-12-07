"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Copy, LoaderCircle, Network, Play, Plus, Search, Trash2 } from "lucide-react";
import { api, type Workflow, type WorkflowOverview, type WorkflowRun } from "@/lib/api";
import { useWorkspace } from "@/components/workspace-provider";
import { Button } from "@/components/ui/button";
import { WorkflowCreateDialog } from "@/components/workflow-create-dialog";

function stamp(value?: string | null) { return value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Never run"; }

export default function WorkflowsPage() {
  const { workspace, loading: workspaceLoading } = useWorkspace();
  const [items, setItems] = useState<Workflow[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [overview, setOverview] = useState<WorkflowOverview | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!workspace) return;
    setLoading(true); setError("");
    try { const [rows, summary] = await Promise.all([api.workflows(workspace.id), api.workflowOverview(workspace.id)]); setItems(rows); setOverview(summary); setRuns(summary.recent_runs); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load workflows."); }
    finally { setLoading(false); }
  }, [workspace]);
  useEffect(() => { if (!workspaceLoading && workspace) void load(); else if (!workspaceLoading) setLoading(false); }, [workspaceLoading, workspace, load]);
  const recent = useMemo(() => [...runs].sort((a,b) => (b.created_at || "").localeCompare(a.created_at || "")).slice(0, 6), [runs]);
  const filtered = items.filter((item) => (item.name + " " + item.description).toLowerCase().includes(query.toLowerCase()) && (filter === "all" || item.status === filter));
  async function run(id: string) { setBusy(true); setError(""); try { const result = await api.runWorkflow(id, {}); await load(); if (result.status === "failed") setError(result.error_message || "Workflow run failed."); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not execute workflow."); } finally { setBusy(false); } }
  async function remove(id: string) { const item=items.find(workflow=>workflow.id===id); if(!window.confirm(`Delete ${item?.name ?? "this workflow"} and its execution history?`))return; setBusy(true); try { await api.deleteWorkflow(id); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete workflow."); } finally { setBusy(false); } }
  async function duplicate(id: string) { setBusy(true); try { await api.duplicateWorkflow(id); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not duplicate workflow."); } finally { setBusy(false); } }

  return <div className="mx-auto max-w-[1440px] space-y-7 px-5 py-8 md:px-8">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><div className="mb-2 flex items-center gap-2 text-[13px] font-medium tracking-[.18em] text-brand"><Network size={14}/> WORKFLOW STUDIO</div><h1 className="font-semibold">Workflow Studio</h1><p className="mt-2 max-w-xl text-sm text-quiet">Design sequential AI workflows and inspect every execution step.</p></div><Button onClick={() => setCreating(true)} disabled={!workspace || busy}><Plus size={16}/> Create workflow</Button></div>
    {creating && workspace && <WorkflowCreateDialog key={workspace.id} workspaceId={workspace.id} onClose={() => setCreating(false)} onCreate={(workflow) => window.location.assign(`/workflows/${workflow.id}`)}/>}
    {error && <div role="alert" className="rounded-xl border border-danger/20 bg-danger/[.06] p-3 text-sm text-danger">{error}</div>}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {[{label:"Total workflows",value:overview?.total_workflows??0},{label:"Active",value:overview?.active_workflows??0},{label:"Drafts",value:overview?.draft_workflows??0},{label:"Completed runs",value:overview?.completed_runs??0},{label:"Failed runs",value:overview?.failed_runs??0}].map(metric=><div key={metric.label} className="rounded-2xl border border-border bg-muted p-4"><p className="text-[13px] text-quiet">{metric.label}</p><p className="mt-2 text-2xl font-semibold">{loading?<span className="text-quiet">—</span>:metric.value}</p></div>)}
    </section>
    <section className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,.7fr)]">
      <div className="rounded-2xl border border-border bg-muted">
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4"><div className="relative min-w-[200px] flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-quiet"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search workflows" aria-label="Search workflows" className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:border-primary/50"/></div><select aria-label="Filter workflows" value={filter} onChange={e=>setFilter(e.target.value)} className="h-10 rounded-lg border border-border bg-elevated px-3 text-[13px]"><option value="all">All statuses</option><option value="draft">Draft</option><option value="active">Active</option><option value="archived">Archived</option></select></div>
        <div className="divide-y divide-border">{loading?<div className="flex justify-center p-12"><LoaderCircle className="animate-spin text-brand"/></div>:filtered.length?filtered.map(workflow=>{const last=workflow.last_executed_at;return <article key={workflow.id} className="flex flex-wrap items-center gap-4 p-4 hover:bg-muted"><div className="flex h-10 w-10 items-center justify-center rounded-xl border border-primary/15 bg-primary/[.07] text-brand"><Network size={18}/></div><div className="min-w-[180px] flex-1"><Link href={`/workflows/${workflow.id}`} className="font-medium hover:text-brand">{workflow.name}</Link><p className="mt-1 truncate text-[13px] text-quiet">{workflow.description || `${workflow.graph_data?.nodes?.length ?? 0} nodes · Created ${stamp(workflow.created_at)}`}</p><p className="mt-1 text-[13px] text-quiet">{workflow.graph_data?.nodes?.length ?? 0} nodes · {workflow.execution_count} runs · Last run {stamp(last)}</p></div><span className={`rounded-full border px-2.5 py-1 text-[13px] capitalize ${workflow.status==="active"?"border-success/20 bg-success/[.06] text-success":"border-border bg-muted text-subtle"}`}>{workflow.status}</span><div className="flex items-center gap-1"><button onClick={()=>void run(workflow.id)} disabled={busy} className="rounded-lg p-2 text-quiet hover:bg-primary/10 hover:text-brand" aria-label={`Run ${workflow.name}`} title="Run"><Play size={15}/></button><Link href={`/workflows/${workflow.id}`} className="rounded-lg px-2 py-1.5 text-[13px] text-subtle hover:bg-muted">Open</Link><button onClick={()=>void duplicate(workflow.id)} className="rounded-lg p-2 text-quiet hover:bg-muted hover:text-foreground" aria-label={`Duplicate ${workflow.name}`} title="Duplicate"><Copy size={14}/></button><button onClick={()=>void remove(workflow.id)} className="rounded-lg p-2 text-quiet hover:bg-danger/10 hover:text-danger" aria-label={`Delete ${workflow.name}`} title="Delete"><Trash2 size={14}/></button></div></article>}) : <div className="p-12 text-center"><Network className="mx-auto mb-3 text-quiet"/><p className="text-sm text-subtle">{query?"No workflows match your search.":"No workflows yet"}</p><p className="mt-1 text-[13px] text-quiet">Create a workflow to start building a repeatable process.</p></div>}</div>
      </div>
      <aside className="rounded-2xl border border-border bg-muted p-4"><div className="mb-4 flex items-center gap-2"><Activity size={16} className="text-accent"/><h2 className="font-medium">Recent executions</h2></div>{recent.length?<div className="space-y-1">{recent.map(run=>{const wf=items.find(x=>x.id===run.workflow_id);return <div key={run.id} className="flex items-start gap-3 rounded-xl p-3 hover:bg-muted"><span className={`mt-1.5 h-2 w-2 rounded-full ${run.status==="completed"?"bg-success":run.status==="failed"?"bg-danger":"bg-primary"}`} aria-label={run.status}/><div className="min-w-0 flex-1"><p className="truncate text-sm">{wf?.name ?? "Workflow"}</p><p className="mt-1 text-[13px] capitalize text-quiet">{run.status} · {stamp(run.created_at)}</p>{run.duration_ms!==null&&<p className="mt-1 text-[13px] text-quiet">{(run.duration_ms/1000).toFixed(1)}s · {run.id.slice(0,8)}</p>}</div></div>})}</div>:<p className="rounded-xl border border-dashed border-border p-6 text-center text-[13px] text-quiet">Execution history appears here after a workflow runs.</p>}</aside>
    </section>
  </div>;
}
