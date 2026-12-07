"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BookOpen, FileText, LoaderCircle, Search, Trash2, UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/components/workspace-provider";
import { api, type Document as KnowledgeDocument, type DocumentDetail, type KnowledgeCitation } from "@/lib/api";

const processing = new Set(["uploaded", "processing"]);
const statusStyle = (value: string) => value === "ready" ? "text-success" : value === "failed" ? "text-danger" : "text-warning";
const citationHref = (item: KnowledgeCitation) => `/knowledge?document=${encodeURIComponent(item.document_id)}&chunk=${encodeURIComponent(item.chunk_id)}`;

function KnowledgeContent() {
  const { workspace, loading: workspaceLoading } = useWorkspace();
  const searchParams = useSearchParams();
  const workspaceId = workspace?.id;
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [results, setResults] = useState<{ query: string; results: (KnowledgeCitation & { content: string; chunk_index: number })[]; citations: KnowledgeCitation[] } | null>(null);
  const [answer, setAnswer] = useState<{ answer: string; citations: KnowledgeCitation[]; evidence_found: boolean } | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const selectedDocument = searchParams.get("document");
  const selectedChunk = searchParams.get("chunk");

  const refresh = useCallback(async () => {
    if (workspaceId) setDocuments(await api.documents(workspaceId));
  }, [workspaceId]);

  useEffect(() => {
    if (workspaceLoading || !workspaceId) { setLoading(false); return; }
    let active = true;
    setLoading(true); setError("");
    api.documents(workspaceId).then((rows) => { if (active) setDocuments(rows); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load documents."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspaceId, workspaceLoading]);

  useEffect(() => {
    if (!workspaceId || !documents.some((item) => processing.has(item.processing_status))) return;
    let active = true;
    const timer = window.setInterval(() => { if (active) void refresh().catch(() => undefined); }, 1800);
    return () => { active = false; window.clearInterval(timer); };
  }, [documents, refresh, workspaceId]);

  useEffect(() => {
    if (!selectedDocument) { setDetail(null); return; }
    let active = true;
    api.document(selectedDocument).then((item) => { if (active) setDetail(item); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load document details."); });
    return () => { active = false; };
  }, [selectedDocument]);

  useEffect(() => {
    if (!selectedChunk || !detail) return;
    window.setTimeout(() => document.getElementById(`chunk-${selectedChunk}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
  }, [detail, selectedChunk]);

  async function uploadFiles(files: FileList | File[]) {
    if (!workspaceId) return;
    setBusy(true); setError(""); setNotice("");
    try {
      let count = 0;
      for (const file of Array.from(files)) { await api.uploadDocument(workspaceId, file); count += 1; }
      setNotice(`${count} document${count === 1 ? "" : "s"} uploaded. Processing will update in the library.`);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Upload failed."); await refresh().catch(() => undefined); }
    finally { setBusy(false); if (fileInput.current) fileInput.current.value = ""; }
  }

  async function searchKnowledge(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!workspaceId || !query.trim()) return;
    setBusy(true); setError(""); setAnswer(null);
    try { setResults(await api.searchKnowledge(workspaceId, query.trim())); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Semantic search failed."); }
    finally { setBusy(false); }
  }

  async function askKnowledge(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!workspaceId || !query.trim()) return;
    setBusy(true); setError(""); setResults(null);
    try { setAnswer(await api.queryKnowledge(workspaceId, query.trim())); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Knowledge query failed."); }
    finally { setBusy(false); }
  }

  async function remove(item: KnowledgeDocument) {
    if (!window.confirm(`Delete ${item.filename} and its indexed chunks? This cannot be undone.`)) return;
    try { await api.deleteDocument(item.id); setDocuments((current) => current.filter((entry) => entry.id !== item.id)); setNotice("Document and indexed content deleted."); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete the document."); }
  }

  async function reprocess(item: KnowledgeDocument) {
    try { const updated = await api.reprocessDocument(item.id); setDocuments((current) => current.map((entry) => entry.id === item.id ? updated : entry)); setNotice(`Reprocessing ${item.filename}.`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not reprocess the document."); }
  }

  return <div className="shell-grid min-h-[calc(100vh-66px)] px-5 py-8 md:px-8 md:py-10"><div className="mx-auto max-w-6xl">
    <div className="mb-7"><div className="mb-3 inline-flex items-center gap-2 rounded-full border border-accent/15 bg-accent/[.05] px-3 py-1.5 text-[13px] tracking-wide text-accent"><BookOpen size={12}/> KNOWLEDGE WORKSPACE</div><h1 className="font-semibold tracking-tight">Private documents, searchable</h1><p className="mt-2 text-sm text-quiet">Upload PDF, TXT, or Markdown. Documents stay in private workspace storage and citations link to indexed passages.</p></div>
    {(error || notice) && <div role={error ? "alert" : "status"} className={`mb-5 rounded-xl border px-4 py-3 text-[13px] ${error ? "border-danger/15 bg-danger/[.04] text-danger" : "border-success/10 bg-success/[.04] text-success"}`}>{error || notice}</div>}
    <section onDragOver={(event) => {event.preventDefault();setDragging(true);}} onDragLeave={() => setDragging(false)} onDrop={(event) => {event.preventDefault();setDragging(false);if (event.dataTransfer.files.length) void uploadFiles(event.dataTransfer.files);}} className={`rounded-2xl border border-dashed p-7 text-center transition-colors ${dragging ? "border-accent/40 bg-accent/[.04]" : "border-border-strong bg-surface/75"}`}>
      <input ref={fileInput} type="file" accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown" multiple className="sr-only" onChange={(event) => {if (event.target.files?.length) void uploadFiles(event.target.files);}} aria-label="Upload PDF, TXT, or Markdown documents"/>
      <UploadCloud size={24} className="mx-auto text-accent"/><h2 className="mt-3 text-sm font-medium text-foreground">Drop documents here</h2><p className="mt-1 text-[13px] text-quiet">PDF, TXT, or Markdown · up to 12 MB per file</p><Button className="mt-4" variant="outline" onClick={() => fileInput.current?.click()} disabled={busy || !workspaceId}>{busy ? <LoaderCircle size={14} className="animate-spin"/> : <UploadCloud size={14}/>}Choose files</Button>
    </section>
    <div className="mt-7 grid gap-6 lg:grid-cols-[.9fr_1.1fr]">
      <section><div className="mb-3 flex items-center justify-between"><h2 className="section-title text-foreground">Document library</h2><span className="text-[13px] text-quiet">{documents.length} saved</span></div>{loading ? <div className="rounded-xl border border-border p-7 text-center text-[13px] text-quiet">Loading private documents…</div> : documents.length === 0 ? <div className="rounded-xl border border-dashed border-border p-7 text-center text-[13px] text-quiet">Your uploaded documents will appear here.</div> : <div className="space-y-2">{documents.map((item) => <article key={item.id} className="rounded-xl border border-border bg-surface/80 p-3"><div className="flex items-start gap-3"><FileText size={16} className="mt-1 shrink-0 text-accent"/><div className="min-w-0 flex-1"><Link href={`/knowledge?document=${encodeURIComponent(item.id)}`} className="block truncate text-[13px] font-medium text-foreground hover:text-accent">{item.filename}</Link><div className="mt-1 text-[13px] text-quiet">{(item.file_size / 1024).toFixed(0)} KB · {new Date(item.created_at).toLocaleDateString()}</div><div className={`mt-2 text-[13px] capitalize ${statusStyle(item.processing_status)}`}>{item.processing_status}{item.metadata.chunk_count ? ` · ${item.metadata.chunk_count} chunks` : ""}</div>{item.error_message && <p className="mb-0 mt-1 text-[13px] text-danger">{item.error_message}</p>}</div><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`Delete ${item.filename}`} onClick={() => void remove(item)}><Trash2 size={13}/></Button>{(item.processing_status === "failed" || item.processing_status === "ready") && <Button size="sm" variant="outline" onClick={() => void reprocess(item)}>Reindex</Button>}</div></div></article>)}</div>}</section>
      <section><h2 className="mb-3 section-title text-foreground">Search and ask</h2><div className="panel p-5"><form onSubmit={searchKnowledge} className="flex gap-2"><Input aria-label="Knowledge search query" placeholder="Search indexed passages…" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={4000}/><Button type="submit" variant="outline" disabled={busy || !query.trim()}><Search size={14}/>Search</Button></form><form onSubmit={askKnowledge} className="mt-2 flex justify-end"><Button type="submit" disabled={busy || !query.trim()}>{busy ? <LoaderCircle size={14} className="animate-spin"/> : <Search size={14}/>}Ask with sources</Button></form></div>
        {results && <div className="mt-3 space-y-2"><div className="text-[13px] uppercase tracking-wide text-quiet">{results.results.length} relevant passages</div>{results.results.map((item) => <article key={item.chunk_id} className="rounded-xl border border-border bg-surface/80 p-3"><Link href={citationHref(item)} className="text-[13px] font-medium text-accent hover:text-accent">{item.document_name}{item.page_number ? ` · page ${item.page_number}` : ""}{item.section_title ? ` · ${item.section_title}` : ""}</Link><p className="mb-0 mt-2 line-clamp-5 whitespace-pre-wrap text-[13px] leading-relaxed text-subtle">{item.content}</p><div className="mt-2 text-[13px] text-quiet">Similarity {Number(item.similarity).toFixed(3)}</div></article>)}</div>}
        {answer && <article className="mt-3 rounded-xl border border-primary/15 bg-primary/[.035] p-4"><h3 className="text-[13px] font-semibold text-brand">Answer {answer.evidence_found ? "grounded in retrieved passages" : "· no matching document evidence"}</h3><p className="mb-0 mt-3 whitespace-pre-wrap text-[13px] leading-relaxed text-subtle">{answer.answer}</p>{answer.citations.length > 0 && <div className="mt-4 border-t border-border pt-3"><div className="mb-2 text-[13px] uppercase tracking-wide text-quiet">Sources</div>{answer.citations.map((item, index) => <Link key={item.chunk_id} href={citationHref(item)} className="mb-1 block text-[13px] text-accent hover:text-accent">[S{index + 1}] {item.document_name}{item.page_number ? ` · page ${item.page_number}` : ""}{item.section_title ? ` · ${item.section_title}` : ""}</Link>)}</div>}</article>}
      </section>
    </div>
    {selectedDocument && <section className="mt-7 rounded-2xl border border-accent/10 bg-surface/90 p-5"><div className="flex items-center justify-between gap-3"><div><h2 className="section-title text-foreground">{detail?.document.filename ?? "Document details"}</h2><p className="mb-0 mt-1 text-[13px] text-quiet">Indexed excerpts with preserved page and section references</p></div><Link href="/knowledge" className="text-[13px] text-quiet hover:text-subtle">Close</Link></div>{!detail ? <div className="mt-4 text-[13px] text-quiet">Loading document excerpts…</div> : detail.chunks.length ? <div className="mt-4 max-h-[520px] space-y-2 overflow-auto">{detail.chunks.map((chunk) => <article id={`chunk-${chunk.id}`} key={chunk.id} className={`scroll-mt-24 rounded-lg border p-3 ${selectedChunk === chunk.id ? "border-accent/30 bg-accent/[.04]" : "border-border"}`}><div className="text-[13px] text-accent">Excerpt {chunk.chunk_index + 1}{chunk.page_number ? ` · page ${chunk.page_number}` : ""}{chunk.section_title ? ` · ${chunk.section_title}` : ""}</div><p className="mb-0 mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-subtle">{chunk.content}</p></article>)}</div> : <p className="mb-0 mt-4 text-[13px] text-quiet">No indexed text chunks are available yet.</p>}</section>}
  </div></div>;
}

export default function KnowledgePage() {
  return <Suspense fallback={<div className="min-h-[calc(100vh-66px)] px-4 py-8 text-center text-[13px] text-quiet">Loading the knowledge workspace…</div>}><KnowledgeContent/></Suspense>;
}
