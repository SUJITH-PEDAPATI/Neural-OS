"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Workspace } from "@neuralos/shared-types";
import { ApiError, api } from "@/lib/api";
import { supabaseConfigured } from "@/lib/config";
import { createClient } from "@/lib/supabase/client";

type WorkspaceState = {
  workspaces: Workspace[];
  workspace: Workspace | null;
  loading: boolean;
  error: string;
  selectWorkspace: (id: string) => void;
  reload: () => Promise<void>;
};

const WorkspaceContext = createContext<WorkspaceState | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    if (!supabaseConfigured) { setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const items = await api.workspaces();
      setWorkspaces(items);
      const savedId = window.localStorage.getItem("neuralos:workspace-id");
      const selected = items.find((item) => item.id === savedId) ?? items[0] ?? null;
      setWorkspace(selected);
      if (selected) window.localStorage.setItem("neuralos:workspace-id", selected.id);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not load workspaces.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const selectWorkspace = useCallback((id: string) => {
    const selected = workspaces.find((item) => item.id === id) ?? null;
    setWorkspace(selected);
    if (selected) window.localStorage.setItem("neuralos:workspace-id", selected.id);
  }, [workspaces]);

  const value = useMemo(() => ({ workspaces, workspace, loading, error, selectWorkspace, reload }), [workspaces, workspace, loading, error, selectWorkspace, reload]);
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used within WorkspaceProvider");
  return context;
}
