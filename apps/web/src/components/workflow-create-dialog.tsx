"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, CirclePlus, Layers3, Search, X } from "lucide-react";
import type { Agent } from "@neuralos/shared-types";
import { api, type Workflow } from "@/lib/api";
import { agentRoles, workflowTemplates, type WorkflowTemplate } from "@/lib/workflow-catalog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function WorkflowCreateDialog({ workspaceId, onClose, onCreate }: {
  workspaceId: string;
  onClose: () => void;
  onCreate: (workflow: Workflow) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<WorkflowTemplate>(workflowTemplates[0]);
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentIds, setAgentIds] = useState<Record<string, string>>({});
  const [agentError, setAgentError] = useState("");
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [retryAgents, setRetryAgents] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requiresAgents = selected.roles.length > 0;
  const templates = workflowTemplates.filter((item) =>
    [item.name, item.category, item.description, ...item.steps].join(" ").toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    if (!requiresAgents) return;
    let current = true;
    setLoadingAgents(true);
    setAgentError("");
    api.agents(workspaceId).then((rows) => {
      if (current) setAgents(rows.filter((agent) => agent.is_active));
    }).catch(() => {
      if (current) {
        setAgents([]);
        setAgentError("Could not load workspace agents.");
      }
    }).finally(() => { if (current) setLoadingAgents(false); });
    return () => { current = false; };
  }, [requiresAgents, retryAgents, workspaceId]);

  const assignments = Object.fromEntries(selected.roles.map((role) => [role,
    agentIds[role] ?? agents.find((agent) => agent.name === agentRoles[role].preferred)?.id ?? agents[0]?.id ?? "",
  ]));
  const missingAgent = selected.roles.some((role) => !agents.some(({ id }) => id === assignments[role]));

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || missingAgent || (requiresAgents && loadingAgents)) return;
    setBusy(true);
    setError("");
    try {
      const title = name.trim() || (selected.id === "blank" ? "Untitled workflow" : selected.name);
      onCreate(await api.createWorkflow(workspaceId, title, selected.graph(assignments)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the workflow.");
      setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="workflow-create-title"
    className="floating-panel m-auto max-h-[calc(100dvh-2rem)] w-[min(800px,calc(100%-2rem))] overflow-auto p-0 text-foreground backdrop:bg-scrim/65"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={create}>
      <div className="flex items-start justify-between gap-4 border-b border-border p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-brand"><Layers3 size={20}/></span>
          <div><h2 id="workflow-create-title" className="section-title">Create workflow</h2><p className="mt-1 text-sm text-subtle">Start blank or choose a connected template.</p></div>
        </div>
        <Button type="button" size="icon" variant="ghost" aria-label="Close workflow creation" onClick={onClose} disabled={busy}><X size={18}/></Button>
      </div>
      <div className="grid md:grid-cols-[1.2fr_1fr]">
        <div className="space-y-3 p-5 sm:p-6">
          <div className="relative"><Search size={16} className="pointer-events-none absolute left-3 top-3 text-quiet"/><Input aria-label="Search templates" placeholder="Search templates" value={query} onChange={(event) => setQuery(event.target.value)} className="pl-9"/></div>
          <fieldset className="max-h-[34vh] space-y-1.5 overflow-auto" disabled={busy}>
            <legend className="sr-only">Workflow template</legend>
            {templates.map((item) => <label key={item.id} className="block cursor-pointer">
              <input type="radio" name="workflow-template" className="peer sr-only" checked={item.id === selected.id} onChange={() => {setSelected(item); setAgentIds({});}}/>
              <span className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5 hover:bg-muted peer-checked:border-primary/45 peer-checked:bg-primary/10 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-primary">
                <span className="text-sm font-medium">{item.name}</span><span className="shrink-0 text-[13px] text-quiet">{item.category}</span>
              </span>
            </label>)}
            {!templates.length && <p className="p-3 text-sm text-subtle">No templates match your search.</p>}
          </fieldset>
        </div>
        <div className="border-t border-border bg-surface p-5 sm:p-6 md:border-l md:border-t-0">
          <h3 className="text-base font-semibold">{selected.name}</h3><p className="mt-2 text-sm text-subtle">{selected.description}</p>
          {selected.steps.length > 0 && <ol aria-label="Template steps" className="mt-3 space-y-1.5 text-[13px] text-subtle">
            {selected.steps.map((step) => <li key={step} className="flex items-center gap-2"><ArrowRight size={13} className="shrink-0 text-brand"/>{step}</li>)}
          </ol>}
          <label className="mt-4 block text-sm font-medium">Workflow name
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} disabled={busy} placeholder={selected.id === "blank" ? "Untitled workflow" : selected.name} className="mt-1.5"/>
          </label>
          {requiresAgents && <div className="mt-3 space-y-3">
            {loadingAgents && <p role="status" className="text-sm text-subtle">Loading your active agents…</p>}
            {agentError && <p role="alert" className="text-sm text-danger">{agentError} <button type="button" onClick={() => setRetryAgents((value) => value + 1)} className="underline">Retry</button></p>}
            {!loadingAgents && !agentError && !agents.length && <p className="text-sm text-subtle">This template needs an active agent. You can activate one in AgentOS.</p>}
            {!loadingAgents && selected.roles.map((role) => agents.length > 0 && <label key={role} className="block text-sm font-medium">{agentRoles[role].label}
              <select value={assignments[role]} onChange={(event) => setAgentIds((ids) => ({ ...ids, [role]: event.target.value }))} disabled={busy}
                className="mt-1.5 h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm">
                {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
              </select>
            </label>)}
          </div>}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border px-5 py-4 sm:px-6">
        {error && <p role="alert" className="mr-auto text-sm text-danger">{error}</p>}
        <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy || missingAgent || (requiresAgents && loadingAgents)}><CirclePlus size={17}/>{busy ? "Creating…" : "Open editor"}</Button>
      </div>
    </form>
  </dialog>;
}
