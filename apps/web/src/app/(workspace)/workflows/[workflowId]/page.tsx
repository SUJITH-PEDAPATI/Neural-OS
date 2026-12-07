"use client";

import "@xyflow/react/dist/style.css";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { addEdge, Background, Controls, Handle, MiniMap, Position, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import { ArrowLeft, CheckCircle2, ChevronDown, CircleAlert, Copy, LoaderCircle, Play, Plus, Save, Search, Sparkles } from "lucide-react";
import Link from "next/link";
import { api, type Workflow, type WorkflowNode, type WorkflowRun, type WorkflowStep } from "@/lib/api";
import { nodePresets, type NodePreset } from "@/lib/workflow-catalog";
import type { Agent } from "@neuralos/shared-types";
import { useWorkspace } from "@/components/workspace-provider";
import { Button } from "@/components/ui/button";

type FlowData = { nodeType: WorkflowNode["type"]; label: string; config: Record<string, unknown>; runStatus?: string };
type FlowNode = Node<FlowData>;
type OpenOutput = { source: string; handle: "true" | "false" | null };
const outputKey = (source: string, handle?: string | null) => `${source}:${handle ?? "next"}`;
const edgeStyle = { stroke: "hsl(var(--primary))", strokeWidth: 1.5 };
const NodeActions = createContext<{ linked: Set<string>; addNext: (output: OpenOutput) => void } | null>(null);
const visuals: Record<string, { icon: string; color: string; sub: string }> = { start: {icon:"▶",color:"text-success border-success/25",sub:"Workflow input"}, agent:{icon:"✦",color:"text-brand border-primary/25",sub:"AgentOS execution"}, condition:{icon:"◇",color:"text-warning border-warning/25",sub:"Conditional branch"}, end:{icon:"■",color:"text-accent border-accent/25",sub:"Workflow output"} };

function AddFromOutput({ source, handle, label }: OpenOutput & { label: string }) {
  const actions = useContext(NodeActions);
  if (!actions || actions.linked.has(outputKey(source, handle))) return null;
  return <button type="button" aria-label={`Add ${handle ? `${handle} branch` : "next step"} after ${label}`}
    onClick={(event) => {event.stopPropagation(); actions.addNext({source, handle});}}
    className="nodrag nopan ml-1 inline-grid size-6 shrink-0 place-items-center rounded-md border border-border bg-surface text-brand hover:border-primary/50 hover:bg-muted">
    <Plus size={13}/>
  </button>;
}

function FlowCard({ id, data, selected }: NodeProps<FlowNode>) {
  const visual = visuals[data.nodeType] ?? visuals.agent;
  const statusColor = data.runStatus === "failed" ? "text-danger" : data.runStatus === "completed" ? "text-success" : "text-brand";
  return <div className={`min-w-[190px] max-w-[240px] overflow-visible rounded-xl border bg-elevated shadow-lg transition-[box-shadow,border-color] ${selected ? "border-primary shadow-primary/25 ring-1 ring-primary/20" : visual.color.split(" ")[1]}`}>
    {data.nodeType !== "start" && <Handle type="target" position={Position.Left} className="!h-2.5 !w-2.5 !border !border-primary/50 !bg-elevated"/>}
    <div className="flex items-center gap-3 px-3 py-3"><span className={`flex h-8 w-8 items-center justify-center rounded-lg border bg-muted ${visual.color}`}>{visual.icon}</span><span className="min-w-0"><span className="block truncate text-[13px] font-medium text-foreground">{data.label || data.nodeType}</span><span className="mt-1 block text-[13px] uppercase tracking-wider text-quiet">{visual.sub}</span></span></div>
    {data.runStatus && <div className={`flex items-center gap-1.5 px-3 pb-2 text-[13px] capitalize ${statusColor}`}><span className="size-1.5 rounded-full bg-current"/>{data.runStatus.replaceAll("_", " ")}</div>}
    {data.nodeType === "condition" ? <div className="border-t border-border px-3 py-1.5 text-[13px]">
      {(["true", "false"] as const).map((branch) => <div key={branch} className={`relative flex min-h-8 items-center justify-end capitalize ${branch === "true" ? "text-success" : "text-danger"}`}>
        {branch}<AddFromOutput source={id} handle={branch} label={data.label}/>
        <Handle id={branch} type="source" position={Position.Right} className={`!-right-[17px] !size-2.5 !border-0 ${branch === "true" ? "!bg-success" : "!bg-danger"}`}/>
      </div>)}
    </div> : data.nodeType !== "end" ? <div className="relative flex min-h-10 items-center justify-end border-t border-border px-3 py-1.5 text-[13px] text-quiet">
      Next<AddFromOutput source={id} handle={null} label={data.label}/>
      <Handle type="source" position={Position.Right} className="!h-2.5 !w-2.5 !border !border-primary/50 !bg-elevated"/>
    </div> : null}
  </div>;
}
const nodeTypes = { workflow: FlowCard };

function toFlow(workflow: Workflow): { nodes: FlowNode[]; edges: Edge[] } {
  return { nodes: (workflow.graph_data?.nodes ?? []).map((node) => ({ id: node.id, type: "workflow", position: node.position, data: { nodeType: node.type, label: node.label || node.type, config: node.config || {} } })), edges: (workflow.graph_data?.edges ?? []).map((edge) => ({ id: edge.id, source: edge.source, target: edge.target, sourceHandle: edge.sourceHandle ?? undefined, targetHandle: edge.targetHandle ?? undefined, animated: false, style: { stroke: "hsl(var(--primary))", strokeWidth: 1.5 } })) };
}
function fromFlow(nodes: FlowNode[], edges: Edge[]): Workflow["graph_data"] {
  return { nodes: nodes.map((node) => ({ id: node.id, type: node.data.nodeType, position: node.position, config: node.data.config, label: node.data.label })), edges: edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target, sourceHandle: edge.sourceHandle ?? null, targetHandle: edge.targetHandle ?? null })) };
}

export default function WorkflowEditorPage({ params }: { params: { workflowId: string } }) {
  const { workspace, loading: workspaceLoading } = useWorkspace();
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [append, setAppend] = useState<OpenOutput | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const canvas = useRef<ReactFlowInstance<FlowNode, Edge> | null>(null);
  const [history, setHistory] = useState<WorkflowRun[]>([]);
  const [activeRun, setActiveRun] = useState<WorkflowRun | null>(null);
  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [runInput, setRunInput] = useState('{"input":"Start your workflow"}');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errors, setErrors] = useState<{ message: string; node_id?: string; edge_id?: string }[]>([]);
  const selected = nodes.find((node) => node.id === selectedId) ?? null;
  const appendSource = nodes.find((node) => node.id === append?.source);
  const linked = useMemo(() => new Set(edges.map((edge) => outputKey(edge.source, edge.sourceHandle))), [edges]);
  const presets = nodePresets.filter((preset) => (!appendSource || preset.type !== "start") &&
    [preset.label, preset.category, preset.description].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const recordedStatus = useMemo(() => new Map(steps.map((step) => [step.node_id, step.status])), [steps]);
  const displayNodes = useMemo(() => recordedStatus.size ? nodes.map((node) => ({
    ...node, data: { ...node.data, runStatus: recordedStatus.get(node.id) },
  })) : nodes, [nodes, recordedStatus]);
  const displayEdges = useMemo(() => activeRun?.status === "running" ? edges.map((edge) => ({
    ...edge, animated: recordedStatus.get(edge.target) === "running",
  })) : edges, [activeRun?.status, edges, recordedStatus]);

  const loadHistory = useCallback(async () => { const rows = await api.workflowRuns(params.workflowId); setHistory(rows); if (rows[0]) { setActiveRun(rows[0]); setSteps(await api.workflowSteps(rows[0].id)); } }, [params.workflowId]);
  useEffect(() => { let mounted = true; if(workspaceLoading)return; if(!workspace){setLoading(false);setNotice("Sign in and select a workspace to open Workflow Studio.");return;} setLoading(true); Promise.all([api.workflow(params.workflowId), api.agents(workspace.id)]).then(async ([item, agentRows]) => { if (!mounted) return; setWorkflow(item); const flow=toFlow(item);setNodes(flow.nodes);setEdges(flow.edges);setAgents(agentRows); await loadHistory(); }).catch((cause) => setNotice(cause instanceof Error ? cause.message : "Could not load workflow.")).finally(() => { if(mounted)setLoading(false); }); return () => { mounted=false; }; }, [params.workflowId, workspace, workspaceLoading, setNodes, setEdges, loadHistory]);
  const activeRunId = activeRun?.id;
  const activeRunStatus = activeRun?.status;
  useEffect(() => { if (!activeRunId || !["queued", "running"].includes(activeRunStatus ?? "")) return; let mounted=true; const poll=async()=>{try{const run=await api.workflowRun(activeRunId);const stepRows=await api.workflowSteps(activeRunId);if(mounted){setActiveRun(run);setSteps(stepRows);setHistory(rows=>rows.map(row=>row.id===run.id?run:row));}}catch{/* Keep the last persisted snapshot visible during transient polling errors. */}}; const timer=window.setInterval(()=>void poll(),1200);return()=>{mounted=false;window.clearInterval(timer);};},[activeRunId,activeRunStatus]);
  const onConnect = useCallback((connection: Connection) => setEdges((current) => {
    const occupied = current.some((edge) => outputKey(edge.source, edge.sourceHandle) === outputKey(connection.source, connection.sourceHandle));
    if (occupied || connection.source === connection.target) return current;
    return addEdge({ ...connection, id: crypto.randomUUID(), style: edgeStyle }, current);
  }), [setEdges]);

  function revealLibrary(from: OpenOutput | null) {
    setAppend(from);
    setQuery("");
    search.current?.focus();
  }

  function uniqueOutput(base: string) {
    const outputs = new Set(nodes.filter((node) => node.data.nodeType === "agent").map((node) => node.data.config.output_variable ?? "result"));
    let name = base;
    for (let suffix = 2; outputs.has(name); suffix++) name = `${base}_${suffix}`;
    return name;
  }

  function addToCanvas(node: FlowNode) {
    setNodes((current) => [...current.map((item) => ({ ...item, selected: false })), node]);
    setSelectedId(node.id);
    const view = canvas.current;
    if (view) void view.setCenter(node.position.x + 110, node.position.y + 58, { zoom: Math.max(view.getZoom(), .8) });
  }

  function addNode(preset: NodePreset) {
    const { type, label } = preset;
    if (nodes.length >= 100 || (type === "start" && nodes.some((node) => node.data.nodeType === "start"))) return;
    if (append && (!appendSource || linked.has(outputKey(append.source, append.handle)))) {
      setAppend(null);
      setNotice("That output is already connected or no longer available.");
      return;
    }
    const id = `${type}_${crypto.randomUUID().slice(0, 8)}`;
    const config: Record<string, unknown> = { ...preset.config };
    const upstream = appendSource?.data.nodeType === "agent" ? String(appendSource.data.config.output_variable ?? "result") : "input";
    if (type === "agent") {
      config.agent_id = agents.find((agent) => agent.is_active)?.id ?? "";
      config.output_variable = uniqueOutput(String(config.output_variable ?? "result"));
      config.input_mapping = String(config.input_mapping ?? "{{input}}").replaceAll("{{input}}", `{{${upstream}}}`);
    }
    if (type === "condition") config.input_variable = upstream;
    if (type === "end") config.output_mapping = `{{${upstream}}}`;
    const position = appendSource ? {
      x: appendSource.position.x + 280,
      y: appendSource.position.y + (append?.handle === "true" ? -90 : append?.handle === "false" ? 90 : 0),
    } : { x: nodes.length ? Math.max(...nodes.map((node) => node.position.x)) + 280 : 0, y: 120 };
    addToCanvas({ id, type: "workflow", position, selected: true, data: { nodeType: type, label, config } });
    if (append) onConnect({ source: append.source, sourceHandle: append.handle, target: id, targetHandle: null });
    setAppend(null);
    setQuery("");
    setErrors([]);
  }

  function duplicateNode() {
    if (!selected || selected.data.nodeType === "start" || nodes.length >= 100) return;
    const id = `${selected.data.nodeType}_${crypto.randomUUID().slice(0, 8)}`;
    const config = { ...selected.data.config };
    if (selected.data.nodeType === "agent") config.output_variable = uniqueOutput(String(config.output_variable ?? "result"));
    const copy: FlowNode = {
      id, type: "workflow", selected: true, position: { x: selected.position.x + 64, y: selected.position.y + 160 },
      data: { ...selected.data, label: `${selected.data.label.slice(0, 115)} copy`, config },
    };
    addToCanvas(copy);
  }
  function updateNode(patch: Partial<FlowData>) { if (!selected) return; setNodes((current) => current.map((node) => node.id === selected.id ? { ...node, data: { ...node.data, ...patch, config: patch.config ? { ...node.data.config, ...patch.config } : node.data.config } } : node)); }
  async function save() { if (!workflow) return; setBusy(true); setNotice(""); try { const updated=await api.updateWorkflow(workflow.id,{name:workflow.name,description:workflow.description,graph_data:fromFlow(nodes,edges),status:workflow.status});setWorkflow(updated);setNotice("Workflow saved."); } catch(cause) { setNotice(cause instanceof Error?cause.message:"Could not save workflow."); } finally { setBusy(false); } }
  async function validate() { if(!workflow||!workspace)return;setBusy(true);try{const result=await api.validateWorkflowGraph(workspace.id,fromFlow(nodes,edges));setErrors(result.errors);setNotice(result.valid?"Workflow is valid and ready to run.":`Found ${result.errors.length} validation issue${result.errors.length===1?"":"s"}.`);}catch(cause){setNotice(cause instanceof Error?cause.message:"Validation failed.");}finally{setBusy(false);} }
  async function run() { if(!workflow)return;setBusy(true);setNotice("Saving workflow and preparing run…");setErrors([]);try{const parsed=JSON.parse(runInput) as Record<string,unknown>;const saved=await api.updateWorkflow(workflow.id,{name:workflow.name,description:workflow.description,graph_data:fromFlow(nodes,edges),status:workflow.status});setWorkflow(saved);const result=await api.runWorkflow(saved.id,parsed);setActiveRun(result);setNotice("Workflow queued; execution status will update here.");await loadHistory();}catch(cause){setNotice(cause instanceof Error?cause.message:"Could not run workflow.");}finally{setBusy(false);} }
  async function chooseRun(id: string) { setActiveRun(history.find((item)=>item.id===id) ?? null);setSteps(await api.workflowSteps(id)); }
  async function retry() { if(!activeRun)return;setBusy(true);try{const result=await api.retryWorkflow(activeRun.id);setActiveRun(result);await loadHistory();setNotice(result.status==="completed"?"Retry completed.":result.error_message||"Retry failed.");}catch(cause){setNotice(cause instanceof Error?cause.message:"Could not retry run.");}finally{setBusy(false);} }

  const field = (label:string, value:unknown, onChange:(value:string)=>void, options?:string[]) => <label className="mb-3 block text-[13px] text-quiet">{label}{options?<select value={String(value??"")} onChange={e=>onChange(e.target.value)} className="mt-1.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-[13px] text-foreground">{options.map(item=><option key={item} value={item}>{item}</option>)}</select>:<input value={String(value??"")} onChange={e=>onChange(e.target.value)} className="mt-1.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-[13px] text-foreground"/>}</label>;

  if (loading) return <div className="flex h-[70vh] items-center justify-center text-quiet"><LoaderCircle className="mr-2 animate-spin"/>Loading workflow…</div>;
  if (!workflow) return <div className="p-8 text-sm text-danger">{notice || "Workflow not found."}</div>;
  const chosenVisual = selected ? visuals[selected.data.nodeType] : null;
  return <div className="flex min-h-[calc(100vh-66px)] flex-col">
    <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 md:px-6"><Link href="/workflows" className="rounded-lg p-2 text-quiet hover:bg-muted" aria-label="Back to Workflow Studio"><ArrowLeft size={17}/></Link><div className="min-w-[180px] flex-1"><input value={workflow.name} onChange={e=>setWorkflow({...workflow,name:e.target.value})} aria-label="Workflow name" className="w-full bg-transparent text-sm font-semibold outline-none"/><input value={workflow.description} onChange={e=>setWorkflow({...workflow,description:e.target.value})} placeholder="Add a description" aria-label="Workflow description" className="mt-1 w-full bg-transparent text-[13px] text-quiet outline-none"/></div><select aria-label="Workflow status" value={workflow.status} onChange={e=>setWorkflow({...workflow,status:e.target.value})} className="h-9 rounded-lg border border-border bg-elevated px-2 text-[13px] capitalize"><option value="draft">Draft</option><option value="active">Active</option><option value="archived">Archived</option></select><span className="hidden text-[13px] text-quiet md:inline">v{workflow.version} · {nodes.length} nodes</span><Button variant="outline" onClick={()=>void validate()} disabled={busy}><CheckCircle2 size={14}/> Validate</Button><Button variant="outline" onClick={()=>void save()} disabled={busy}><Save size={14}/> Save</Button><Button onClick={()=>void run()} disabled={busy}><Play size={14}/> Run workflow</Button></div>
    {notice&&<div role="status" className="border-b border-border bg-muted px-5 py-2 text-[13px] text-subtle">{notice}</div>}
    <div className="grid min-h-[570px] flex-1 grid-cols-1 xl:grid-cols-[220px_minmax(0,1fr)_270px]">
      <aside className="border-b border-border bg-surface p-4 xl:border-b-0 xl:border-r" aria-label="Node library">
        <h2 className="mb-3 text-[15px] font-semibold">Node library</h2>
        {appendSource && <div className="mb-3 flex items-center justify-between gap-1 rounded-lg bg-primary/10 p-2 text-[13px] text-brand">
          <span className="min-w-0 truncate">After {appendSource.data.label}{append?.handle ? ` ? ${append.handle}` : ""}</span>
          <button type="button" onClick={() => revealLibrary(null)} className="shrink-0 underline">Clear</button>
        </div>}
        <div className="relative mb-4"><Search size={15} className="pointer-events-none absolute left-3 top-3 text-quiet"/>
          <input ref={search} aria-label="Search workflow nodes" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search nodes" className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-2 text-sm"/>
        </div>
        <div className="max-h-[38vh] space-y-3 overflow-auto xl:max-h-[64vh]">
          {["Trigger", "Action", "Logic", "Output"].map((category) => {
            const items = presets.filter((item) => item.category === category);
            return items.length ? <div key={category}>
              <h3 className="mb-1.5 text-[13px] font-medium text-quiet">{category}</h3>
              <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-1">
                {items.map((item) => <button type="button" key={item.id} onClick={() => addNode(item)}
                  disabled={nodes.length >= 100 || (item.type === "start" && nodes.some((node) => node.data.nodeType === "start"))}
                  className="block min-w-0 rounded-lg border border-border bg-elevated px-2.5 py-2 text-left hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-50">
                  <span className="flex items-center gap-2 text-[13px] font-medium"><span aria-hidden="true">{visuals[item.type].icon}</span>{item.label}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-quiet">{item.description}</span>
                </button>)}
              </div>
            </div> : null;
          })}
          {!presets.length && <p className="text-sm text-subtle">No nodes match your search.</p>}
        </div>
      </aside>
      <section className="relative min-h-[420px] min-w-0 bg-background md:min-h-[510px]"><NodeActions.Provider value={{ linked, addNext: revealLibrary }}><ReactFlow onInit={(instance) => { canvas.current = instance; }} nodes={displayNodes} edges={displayEdges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onNodeClick={(_,node)=>setSelectedId(node.id)} onPaneClick={()=>setSelectedId(null)} fitView deleteKeyCode={["Backspace","Delete"]} nodesConnectable nodesDraggable elementsSelectable proOptions={{hideAttribution:true}}><Background color="hsl(var(--border-strong))" gap={24} size={1}/><Controls className="!border-border !bg-elevated [&>button]:!border-border [&>button]:!bg-elevated [&>button]:!fill-subtle"/><MiniMap pannable zoomable nodeColor={(node)=>({start:"hsl(var(--success))",agent:"hsl(var(--primary))",condition:"hsl(var(--warning))",end:"hsl(var(--accent))"}[(node.data as FlowData).nodeType]??"hsl(var(--text-muted))")}/></ReactFlow></NodeActions.Provider>{!nodes.length && <div className="pointer-events-none absolute inset-0 grid place-items-center"><Button className="pointer-events-auto" onClick={() => revealLibrary(null)}><Plus size={17}/>Add first step</Button></div>}<div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-border bg-surface/85 px-2.5 py-1.5 text-[13px] text-quiet">SEQUENTIAL EXECUTION · DRAG TO ARRANGE</div></section>
      <aside className="border-t border-border bg-surface lg:border-l lg:border-t-0"><div className="border-b border-border px-4 py-3 text-[13px] font-semibold tracking-[.15em] text-quiet">{selected?"NODE CONFIGURATION":"EXECUTION"}</div>{selected? <div className="p-4">{chosenVisual&&<div className={`mb-4 flex items-center gap-2 text-[13px] ${chosenVisual.color.split(" ")[0]}`}><Sparkles size={14}/><span className="capitalize">{selected.data.nodeType} node</span></div>}{field("Label",selected.data.label,value=>updateNode({label:value}))}{selected.data.nodeType==="agent"&&<><label className="mb-3 block text-[13px] text-quiet">Agent<select value={String(selected.data.config.agent_id ?? "")} onChange={(event) => updateNode({ config: { agent_id: event.target.value } })} className="mt-1.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-[13px] text-foreground"><option value="">Select an agent</option>{agents.filter((agent) => agent.is_active).map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label><p className="-mt-2 mb-3 text-[13px] text-quiet">{agents.find(a=>a.id===selected.data.config.agent_id)?.name ?? "Select an active workspace agent."}</p>{field("Input mapping",selected.data.config.input_mapping,value=>updateNode({config:{input_mapping:value}}))}{field("Output variable",selected.data.config.output_variable,value=>updateNode({config:{output_variable:value}}))}{field("Instructions override",selected.data.config.instructions_override,value=>updateNode({config:{instructions_override:value}}))}{field("Timeout seconds",selected.data.config.timeout_seconds,value=>updateNode({config:{timeout_seconds:Number(value)}}))}{field("Retries (0–2)",selected.data.config.retries,value=>updateNode({config:{retries:Number(value)}}))}</>}{selected.data.nodeType==="condition"&&<>{field("Input variable",selected.data.config.input_variable,value=>updateNode({config:{input_variable:value}}))}{field("Operator",selected.data.config.operator,value=>updateNode({config:{operator:value}}),["equals","not_equals","contains","greater_than","less_than","is_empty","is_not_empty"])}{field("Comparison value",selected.data.config.comparison_value,value=>updateNode({config:{comparison_value:value}}))}<p className="text-[13px] text-quiet">The true and false output handles select a deterministic branch.</p></>}{selected.data.nodeType==="start"&&<>{field("Input description",selected.data.config.input_description,value=>updateNode({config:{input_description:value}}))}<label className="mb-3 block text-[13px] text-quiet">Input schema (JSON)<textarea value={JSON.stringify(selected.data.config.input_schema??{},null,2)} onChange={e=>{try{updateNode({config:{input_schema:JSON.parse(e.target.value)}});}catch{/* Preserve the last valid JSON schema while editing. */}}} className="mt-1.5 h-20 w-full rounded-lg border border-border bg-surface p-2 font-mono text-[13px]"/></label><label className="mb-3 block text-[13px] text-quiet">Default input<textarea value={String(selected.data.config.default_input??"")} onChange={e=>updateNode({config:{default_input:e.target.value}})} className="mt-1.5 h-20 w-full rounded-lg border border-border bg-surface p-2 text-[13px]"/></label></>}{selected.data.nodeType==="end"&&<>{field("Final output mapping",selected.data.config.output_mapping,value=>updateNode({config:{output_mapping:value}}))}{field("Output summary",selected.data.config.summary,value=>updateNode({config:{summary:value}}))}</>}<div className="mt-3 flex flex-wrap gap-2">{selected.data.nodeType !== "start" && <Button type="button" size="sm" variant="outline" disabled={nodes.length >= 100} onClick={duplicateNode}><Copy size={14}/>Duplicate</Button>}<button onClick={()=>{setNodes(all=>all.filter(n=>n.id!==selected.id));setEdges(all=>all.filter(e=>e.source!==selected.id&&e.target!==selected.id));setSelectedId(null);}} className="rounded-lg border border-danger/15 px-3 py-2 text-[13px] text-danger hover:bg-danger/[.05]">Delete node</button></div></div> : <div className="p-4"><label className="mb-4 block text-[13px] text-quiet">Run input (JSON)<textarea value={runInput} onChange={e=>setRunInput(e.target.value)} className="mt-1.5 h-20 w-full rounded-lg border border-border bg-background p-2 font-mono text-[13px] text-subtle"/></label>{activeRun?.status==="running"&&<p className="mb-3 rounded-lg border border-primary/10 bg-primary/[.04] p-2 text-[13px] text-brand">Current node: {String(activeRun.output_data?.current_node??"Preparing…")}</p>}<div className="mb-3 flex items-center justify-between"><span className="text-[13px] font-medium text-subtle">RUN HISTORY</span><button onClick={()=>void loadHistory()} className="text-[13px] text-brand">Refresh</button></div><select aria-label="Execution history" value={activeRun?.id??""} onChange={e=>void chooseRun(e.target.value)} className="mb-3 h-9 w-full rounded-lg border border-border bg-background px-2 text-[13px]">{history.length?history.map(item=><option key={item.id} value={item.id}>{item.status} · {new Date(item.created_at).toLocaleString()}</option>):<option value="">No executions</option>}</select>{activeRun&&<div className="space-y-3"><div className="rounded-xl border border-border bg-muted p-3"><div className="flex items-center gap-2 text-[13px] capitalize"><span className={`h-2 w-2 rounded-full ${activeRun.status==="completed"?"bg-success":activeRun.status==="failed"?"bg-danger":"bg-primary"}`}/>{activeRun.status}</div><p className="mt-2 break-all font-mono text-[13px] text-quiet">{activeRun.id}</p><p className="mt-1 text-[13px] text-quiet">Duration: {activeRun.duration_ms===null?"—":`${(activeRun.duration_ms/1000).toFixed(2)}s`}</p>{activeRun.error_message&&<p className="mt-2 text-[13px] text-danger">{activeRun.error_message}</p>}{activeRun.status==="failed"&&<Button variant="outline" onClick={()=>void retry()} disabled={busy} className="mt-3 w-full">Retry failed run</Button>}</div><div className="space-y-2">{steps.map(step=><details key={step.id} className="rounded-lg border border-border bg-background p-2"><summary className="flex cursor-pointer list-none items-center gap-2 text-[13px]"><span aria-label={step.status} className={`h-1.5 w-1.5 rounded-full ${step.status==="completed"?"bg-success":step.status==="failed"?"bg-danger":step.status==="running"?"bg-primary":"bg-muted"}`}/><span className="flex-1 truncate">{nodes.find(n=>n.id===step.node_id)?.data.label??step.node_id}</span><span className="capitalize text-quiet">{step.status}</span><span className="text-quiet">{step.duration_ms===null?"":`${step.duration_ms}ms`}</span><ChevronDown size={11} className="text-quiet"/></summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[13px] text-quiet">{JSON.stringify(step.output_data??step.error_message??step.input_data,null,2)}</pre></details>)}</div></div>}</div>}</aside>
    </div>
    {errors.length>0&&<div className="border-t border-warning/10 bg-warning/[.025] px-4 py-3"><div className="mb-1 flex items-center gap-2 text-[13px] font-medium text-warning"><CircleAlert size={13}/> Validation issues</div><ul className="space-y-1">{errors.map((error,index)=><li key={`${error.node_id??error.edge_id??"graph"}-${index}`} className="text-[13px] text-warning">{error.node_id&&<button onClick={()=>setSelectedId(error.node_id!)} className="mr-1 text-warning underline">{error.node_id}</button>}{error.message}</li>)}</ul></div>}
  </div>;
}
