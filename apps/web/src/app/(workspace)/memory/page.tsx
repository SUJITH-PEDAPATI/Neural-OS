"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Brain, Check, Clock3, Plus, RefreshCw, Search, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/components/workspace-provider";
import { api, type Memory } from "@/lib/api";

const categories: Memory["memory_type"][] = ["episodic", "semantic", "procedural", "project"];
const labels: Record<Memory["memory_type"], string> = { episodic: "Episodic", semantic: "Semantic", procedural: "Procedural", project: "Project" };

export default function MemoryPage() {
  const { workspace, loading: workspaceLoading } = useWorkspace();
  const workspaceId = workspace?.id;
  const [items, setItems] = useState<Memory[]>([]);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [query, setQuery] = useState("");
  const [searchIds, setSearchIds] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [memoryType, setMemoryType] = useState<Memory["memory_type"]>("semantic");
  const [importance, setImportance] = useState("0.5");
  const [sourceType, setSourceType] = useState<"conversation" | "task">("conversation");
  const [sourceId, setSourceId] = useState("");

  const refresh = useCallback(async () => {
    if (!workspaceId) return;
    setItems(await api.memories(workspaceId));
  }, [workspaceId]);

  useEffect(() => {
    if (workspaceLoading || !workspaceId) { setLoading(false); return; }
    let active = true;
    setLoading(true); setError("");
    api.memories(workspaceId).then((rows) => { if (active) setItems(rows); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load workspace memories."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspaceId, workspaceLoading]);

  const visible = useMemo(() => {
    const filtered = items.filter((item) => (!selectedCategory || item.memory_type === selectedCategory) && (searchIds === null || searchIds.includes(item.id)));
    return filtered;
  }, [items, searchIds, selectedCategory]);

  async function search() {
    if (!workspace || !query.trim()) { setSearchIds(null); return; }
    setSaving(true); setError("");
    try { const result = await api.searchMemories(workspace.id, query.trim(), (selectedCategory || undefined) as Memory["memory_type"] | undefined); setSearchIds(result.results.map((item) => item.id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Memory search failed."); }
    finally { setSaving(false); }
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!workspace || !title.trim() || !content.trim()) return;
    setSaving(true); setError("");
    try { await api.createMemory({ workspace_id: workspace.id, memory_type: memoryType, title: title.trim(), content: content.trim(), importance: Number(importance) }); setTitle(""); setContent(""); setShowCreate(false); setSearchIds(null); setNotice("Memory saved and available for retrieval."); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save this memory."); }
    finally { setSaving(false); }
  }

  async function edit(item: Memory) {
    const nextTitle = window.prompt("Memory title", item.title); if (nextTitle === null) return;
    const nextContent = window.prompt("Memory content", item.content); if (nextContent === null) return;
    try { await api.updateMemory(item.id, { title: nextTitle.trim(), content: nextContent.trim() }); setNotice("Memory updated."); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update this memory."); }
  }

  async function approve(item: Memory) {
    try { await api.updateMemory(item.id, { is_approved: true }); setNotice("Extracted memory approved and added to retrieval."); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not approve this memory."); }
  }

  async function remove(item: Memory) {
    if (!window.confirm(`Delete “${item.title}”? This cannot be undone.`)) return;
    try { await api.deleteMemory(item.id); setNotice("Memory deleted."); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete this memory."); }
  }

  async function extract(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!workspace || !sourceId.trim()) return;
    setSaving(true); setError("");
    try { const result = await api.extractMemories(workspace.id, sourceType, sourceId.trim()); setNotice(`${result.created} extracted memories saved for your review.`); setSourceId(""); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Memory extraction failed."); }
    finally { setSaving(false); }
  }

  const counts = categories.map((category) => ({ category, count: items.filter((item) => item.memory_type === category).length }));
  return <div className="shell-grid min-h-[calc(100vh-66px)] px-5 py-8 md:px-8 md:py-10"><div className="mx-auto max-w-6xl">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><div className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/15 bg-primary/[.06] px-3 py-1.5 text-[13px] tracking-wide text-brand"><Brain size={12}/> MEMORY CORE</div><h1 className="font-semibold tracking-tight">Workspace memory</h1><p className="mt-2 text-sm text-quiet">Inspect and curate useful context. Extracted suggestions stay out of retrieval until approved.</p></div><Button onClick={() => setShowCreate((value) => !value)}><Plus size={15}/>Add memory</Button></div>
    {(error || notice) && <div role={error ? "alert" : "status"} className={`mt-5 rounded-xl border px-4 py-3 text-[13px] ${error ? "border-danger/15 bg-danger/[.04] text-danger" : "border-success/10 bg-success/[.04] text-success"}`}>{error || notice}</div>}
    <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{counts.map(({ category, count }) => <button key={category} onClick={() => {setSelectedCategory(selectedCategory === category ? "" : category);setSearchIds(null);}} className={`rounded-xl border p-4 text-left transition-colors ${selectedCategory === category ? "border-primary/30 bg-primary/[.07]" : "border-border bg-surface/80 hover:border-border-strong"}`}><div className="text-[13px] uppercase tracking-wider text-quiet">{labels[category]}</div><div className="mt-2 text-2xl font-semibold text-foreground">{count}</div><div className="mt-1 text-[13px] text-quiet">saved memories</div></button>)}</div>
    <div className="mt-5 flex flex-wrap gap-2"><form onSubmit={(event) => {event.preventDefault();void search();}} className="flex min-w-[260px] flex-1 gap-2"><Input aria-label="Search memories" placeholder="Semantic search memories…" value={query} onChange={(event) => setQuery(event.target.value)}/><Button type="submit" variant="outline" disabled={saving || !query.trim()}><Search size={14}/>Search</Button>{searchIds !== null && <Button type="button" variant="ghost" onClick={() => setSearchIds(null)}>Clear</Button>}</form><Button variant="outline" onClick={() => void refresh()} disabled={loading}><RefreshCw size={13}/>Refresh</Button></div>
    {showCreate && <form onSubmit={create} className="mt-4 grid gap-3 rounded-2xl border border-primary/15 bg-surface/90 p-5 md:grid-cols-2"><label className="text-[13px] text-subtle">Category<select value={memoryType} onChange={(event) => setMemoryType(event.target.value as Memory["memory_type"])} className="mt-2 h-10 w-full rounded-lg border border-border bg-surface px-3 text-[13px] text-foreground">{categories.map((category) => <option key={category} value={category}>{labels[category]}</option>)}</select></label><label className="text-[13px] text-subtle">Importance · {Number(importance).toFixed(1)}<input aria-label="Importance" type="range" min="0" max="1" step="0.1" value={importance} onChange={(event) => setImportance(event.target.value)} className="mt-3 block w-full accent-primary"/></label><label className="text-[13px] text-subtle md:col-span-2">Title<Input className="mt-2" maxLength={180} value={title} onChange={(event) => setTitle(event.target.value)} required/></label><label className="text-[13px] text-subtle md:col-span-2">Memory<textarea value={content} onChange={(event) => setContent(event.target.value)} maxLength={8000} rows={3} required className="mt-2 w-full rounded-lg border border-border bg-muted px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"/></label><div className="flex justify-end gap-2 md:col-span-2"><Button type="button" variant="ghost" onClick={() => setShowCreate(false)}>Close</Button><Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save memory"}</Button></div></form>}
    <details className="mt-4 rounded-xl border border-border bg-muted p-4"><summary className="cursor-pointer text-[13px] font-medium text-subtle"><Sparkles size={13} className="mr-2 inline text-brand"/>Extract suggestions from a saved conversation or completed task</summary><form onSubmit={extract} className="mt-4 flex flex-col gap-2 sm:flex-row"><select value={sourceType} onChange={(event) => setSourceType(event.target.value as "conversation" | "task")} className="h-10 rounded-lg border border-border bg-surface px-3 text-[13px]"><option value="conversation">Conversation</option><option value="task">Completed task</option></select><Input aria-label="Source record ID" value={sourceId} onChange={(event) => setSourceId(event.target.value)} placeholder="Paste the record ID"/><Button type="submit" variant="outline" disabled={saving || !sourceId.trim()}>Extract for review</Button></form></details>
    <section className="mt-6 space-y-3">{loading ? <div className="rounded-xl border border-border p-8 text-center text-[13px] text-quiet">Loading workspace memories…</div> : visible.length === 0 ? <div className="rounded-2xl border border-dashed border-border p-10 text-center"><Brain size={22} className="mx-auto text-quiet"/><h2 className="mt-3 text-sm font-medium text-subtle">{searchIds?.length === 0 ? "No matching memories" : "No memories in this view"}</h2><p className="mt-1 text-[13px] text-quiet">Add useful project facts or extract candidates from a saved interaction.</p></div> : visible.map((item) => <article key={item.id} className="panel p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><span className="rounded-full border border-primary/15 bg-primary/[.05] px-2 py-1 text-[13px] uppercase tracking-wide text-brand">{labels[item.memory_type]}</span><span className={`rounded-full px-2 py-1 text-[13px] ${item.is_approved ? "bg-success/[.07] text-success" : "bg-warning/[.08] text-warning"}`}>{item.is_approved ? (item.source_type === "user" ? "Created by you" : "Approved" ) : "Extracted · needs review"}</span></div><button onClick={() => void edit(item)} className="mt-3 text-left text-sm font-semibold text-foreground hover:text-brand">{item.title}</button></div><div className="flex gap-1">{!item.is_approved && <Button size="sm" onClick={() => void approve(item)}><Check size={13}/>Approve</Button>}<Button size="icon" variant="ghost" aria-label={`Delete ${item.title}`} onClick={() => void remove(item)}><Trash2 size={14}/></Button></div></div><p className="mb-0 mt-3 whitespace-pre-wrap text-[13px] leading-relaxed text-subtle">{item.content}</p><div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-quiet"><span>Importance {Number(item.importance).toFixed(2)}</span><span>Confidence {Number(item.confidence).toFixed(2)}</span><span>Source: {item.source_label || item.source_type}</span><span className="inline-flex items-center gap-1"><Clock3 size={10}/>{new Date(item.updated_at).toLocaleString()}</span>{item.source_id && <span className="font-mono">{item.source_id}</span>}</div></article>)}</section>
  </div></div>;
}
