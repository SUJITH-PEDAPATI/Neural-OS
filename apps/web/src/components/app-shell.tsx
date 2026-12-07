"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Bell, ChevronDown, ChevronsUpDown, Command, LogOut, Menu, Moon, Network, PanelLeftClose, PanelLeftOpen, Search, Sun, X } from "lucide-react";
import { navigation } from "@/lib/navigation";
import { createClient } from "@/lib/supabase/client";
import { supabaseConfigured } from "@/lib/config";
import { useWorkspace } from "@/components/workspace-provider";
import { ThemeSelector } from "./theme-selector";
import { useTheme } from "./theme-provider";
import { Button } from "./ui/button";

type MenuName = "appearance" | "profile" | "workspace";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const reducedMotion = useReducedMotion();
  const { theme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [menu, setMenu] = useState<MenuName | null>(null);
  const [query, setQuery] = useState("");
  const [userLabel, setUserLabel] = useState("Guest User");
  const paletteTrigger = useRef<HTMLButtonElement>(null);
  const paletteDialog = useRef<HTMLDivElement>(null);
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const mobileDialog = useRef<HTMLDivElement>(null);
  const { workspaces, workspace, loading: workspacesLoading, selectWorkspace } = useWorkspace();

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      const name = user?.user_metadata?.display_name ?? user?.user_metadata?.full_name ?? user?.email;
      setUserLabel(name ? String(name) : "Guest User");
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (mobileOpen) mobileDialog.current?.querySelector<HTMLButtonElement>('[aria-label="Close navigation"]')?.focus();
  }, [mobileOpen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const openDialog = paletteOpen ? paletteDialog.current : mobileOpen && mobileDialog.current?.offsetWidth ? mobileDialog.current : null;
      if (openDialog && event.key === "Tab") {
        const focusable = openDialog.querySelectorAll<HTMLElement>("input, button, a[href]");
        const first = focusable?.[0];
        const last = focusable && focusable[focusable.length - 1];
        if (first && last && (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        setMenu(null);
      }
      if (event.key === "Escape") {
        if (paletteOpen) paletteTrigger.current?.focus();
        else if (menu) document.querySelector<HTMLButtonElement>(`[data-menu-trigger="${menu}"][aria-expanded="true"]`)?.focus();
        else if (mobileOpen) {
          setMobileOpen(false);
          mobileTrigger.current?.focus();
        }
        setPaletteOpen(false);
        setMenu(null);
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest("[data-shell-menu]")) setMenu(null);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [menu, mobileOpen, paletteOpen]);

  const current = navigation.find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`)) ?? navigation[0];
  const filtered = navigation.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const initials = userLabel.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "GU";
  const workspaceLabel = workspace?.name ?? (workspacesLoading ? "Loading workspace…" : "Choose workspace");

  function toggleMenu(value: MenuName) {
    setMenu((open) => open === value ? null : value);
  }

  async function signOut() {
    const supabase = createClient();
    if (supabase) await supabase.auth.signOut();
    window.location.assign("/login");
  }

  function sidebar(mobile: boolean) {
    const narrow = collapsed && !mobile;
    return (
      <aside className={`theme-surface flex h-full shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 ${narrow ? "w-[76px]" : "w-[252px]"}`}>
        <div className={`flex min-h-[72px] items-center gap-3 border-b border-border ${narrow ? "justify-center" : "justify-between px-4"}`}>
          <Link href="/dashboard" onClick={() => setMobileOpen(false)} className="flex items-center gap-3 rounded-lg" aria-label="NEURALOS dashboard">
            <span className="grid size-9 shrink-0 place-items-center rounded-[11px] border border-primary/35 bg-gradient-to-br from-primary/25 to-secondary/10 text-brand"><Network size={19} strokeWidth={1.8}/></span>
            {!narrow && <span className="text-[15px] font-bold tracking-[.13em]">NEURAL<span className="text-brand">OS</span></span>}
          </Link>
          {mobile && <Button variant="ghost" size="icon" onClick={() => {setMobileOpen(false); mobileTrigger.current?.focus();}} aria-label="Close navigation"><X size={18}/></Button>}
        </div>
        <div className="relative mx-3 mt-4" data-shell-menu>
          <button type="button" data-menu-trigger="workspace" onClick={() => toggleMenu("workspace")} className={`flex min-h-11 w-full items-center gap-3 rounded-xl border border-border bg-elevated p-2 text-left hover:border-border-strong ${narrow ? "justify-center" : ""}`} aria-label="Choose workspace" aria-expanded={menu === "workspace"}>
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/15 text-[13px] font-semibold text-brand">{workspace?.name.slice(0, 2).toUpperCase() ?? "N"}</span>
            {!narrow && <><span className="min-w-0 flex-1 truncate text-sm font-medium">{workspaceLabel}</span><ChevronsUpDown size={15} className="shrink-0 text-quiet"/></>}
          </button>
          {menu === "workspace" && <div className="floating-panel page-enter absolute left-0 top-full z-40 mt-2 w-56 p-1.5">
            {workspaces.length ? workspaces.map((item) => <button key={item.id} onClick={() => {selectWorkspace(item.id); setMenu(null);}} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-[13px] hover:bg-muted" aria-pressed={workspace?.id === item.id}><span className="flex-1 truncate">{item.name}</span><span className="text-quiet">{item.role}</span></button>) : <p className="px-3 py-2 text-[13px] text-subtle">No workspaces available.</p>}
          </div>}
        </div>
        {!narrow && <div className="px-5 pb-2 pt-5 text-[13px] font-medium text-quiet">Workspace</div>}
        <nav aria-label="Main navigation" className={`min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3 ${narrow ? "pt-4" : ""}`}>
          {navigation.map(({ href, label, icon: Icon }) => {
            const active = current.href === href;
            return <Link key={href} href={href} onClick={() => {setMobileOpen(false); setMenu(null);}} title={narrow ? label : undefined} aria-label={label} aria-current={active ? "page" : undefined}
              className={`group relative flex min-h-10 items-center gap-3 rounded-lg px-3 text-[14px] font-medium transition-colors ${narrow ? "justify-center" : ""} ${active ? "bg-primary/15 text-brand" : "text-subtle hover:bg-muted hover:text-foreground"}`}>
              {active && <motion.span layoutId={mobile ? "mobile-active-route" : "desktop-active-route"} transition={{ duration: reducedMotion ? 0 : .2 }} className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary"/>}
              <Icon size={18} strokeWidth={1.75} className="shrink-0 transition-transform duration-150 group-hover:translate-x-0.5"/>{!narrow && label}
            </Link>;
          })}
        </nav>
        <div className={`flex items-center gap-2 border-t border-border p-3 ${narrow ? "justify-center" : "justify-between"}`}>
          {!narrow && <span className="flex min-w-0 items-center gap-2 px-1 text-[13px] text-quiet"><span className={`size-1.5 shrink-0 rounded-full ${workspace ? "bg-success" : "bg-warning"}`}/>{workspace ? "Workspace connected" : "Workspace unavailable"}</span>}
          {!mobile && <Button variant="ghost" size="icon" onClick={() => setCollapsed(!collapsed)} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed}>{collapsed ? <PanelLeftOpen size={18}/> : <PanelLeftClose size={18}/>}</Button>}
        </div>
      </aside>
    );
  }

  return <div className="theme-surface flex min-h-screen bg-background">
    <div className="sticky top-0 hidden h-dvh shrink-0 md:block">{sidebar(false)}</div>
    <AnimatePresence>{mobileOpen && <div className="fixed inset-0 z-50 md:hidden">
      <motion.button initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} className="absolute inset-0 bg-scrim/65" onClick={() => {setMobileOpen(false); mobileTrigger.current?.focus();}} aria-label="Close navigation overlay"/>
      <motion.div ref={mobileDialog} role="dialog" aria-modal="true" aria-label="Workspace navigation" initial={{x:reducedMotion ? 0 : -252}} animate={{x:0}} exit={{x:reducedMotion ? 0 : -252}} transition={{duration:reducedMotion ? 0 : .2}} className="absolute inset-y-0 left-0">{sidebar(true)}</motion.div>
    </div>}</AnimatePresence>
    <div className="min-w-0 flex-1">
      <header className="theme-surface sticky top-0 z-30 flex h-[66px] items-center gap-1.5 border-b border-border bg-background/90 px-3 backdrop-blur-xl sm:gap-3 sm:px-5 xl:px-8">
        <Button ref={mobileTrigger} variant="ghost" size="icon" onClick={() => setMobileOpen(true)} className="md:hidden" aria-label="Open navigation" aria-expanded={mobileOpen}><Menu size={20}/></Button>
        <div className="min-w-0 flex-1 truncate text-sm font-semibold sm:text-base">{current.label}</div>
        <Button ref={paletteTrigger} variant="outline" size="icon" onClick={() => {setQuery(""); setPaletteOpen(true); setMenu(null);}} className="sm:w-auto sm:px-3" aria-label="Search modules"><Search size={17}/><span className="hidden sm:inline">Search</span><kbd className="hidden items-center gap-0.5 rounded border border-border px-1.5 text-[12px] text-quiet lg:inline-flex"><Command size={11}/> K</kbd></Button>
        <div className="relative" data-shell-menu>
          <Button variant="ghost" size="icon" data-menu-trigger="appearance" aria-label="Theme options" aria-expanded={menu === "appearance"} onClick={() => toggleMenu("appearance")}>{theme === "dark" ? <Moon size={18}/> : <Sun size={18}/>}</Button>
          {menu === "appearance" && <div className="floating-panel page-enter absolute right-0 top-full mt-3 w-[230px] p-3"><p className="mb-2 text-sm font-semibold">Appearance</p><ThemeSelector/></div>}
        </div>
        <Link href="/executions" aria-label="Execution activity" title="Execution activity" className="hidden size-9 place-items-center rounded-lg text-subtle hover:bg-muted sm:grid"><Bell size={17}/></Link>
        <div className="relative" data-shell-menu>
          <button data-menu-trigger="profile" aria-label="Profile menu" aria-expanded={menu === "profile"} onClick={() => toggleMenu("profile")} className="flex min-h-10 items-center gap-1 rounded-xl px-1 hover:bg-muted">
            <span className="grid size-8 place-items-center rounded-full border border-primary/25 bg-primary/10 text-[13px] font-semibold text-brand">{initials}</span>
            <ChevronDown size={13} className="hidden text-quiet sm:block"/>
          </button>
          {menu === "profile" && <div className="floating-panel page-enter absolute right-0 top-full mt-3 w-64 space-y-3 p-3">
            <p className="truncate text-sm font-semibold">{userLabel}</p>
            <ThemeSelector/>
            <Link href="/settings" onClick={() => setMenu(null)} className="block rounded-lg px-2 py-2 text-sm text-subtle hover:bg-muted">Settings</Link>
            {supabaseConfigured && <Button variant="ghost" size="sm" onClick={signOut} className="w-full justify-start"><LogOut size={16}/>Sign out</Button>}
          </div>}
        </div>
      </header>
      <main><div key={pathname} className="page-enter">{children}</div></main>
    </div>
    <AnimatePresence>{paletteOpen && <motion.div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-scrim/65 px-4 pt-[12vh] backdrop-blur-sm" initial={{opacity:reducedMotion ? 1 : 0}} animate={{opacity:1}} exit={{opacity:reducedMotion ? 1 : 0}} transition={{duration: reducedMotion ? 0 : .16}} onMouseDown={(e) => {if (e.target === e.currentTarget) {setPaletteOpen(false); paletteTrigger.current?.focus();}}}>
      <div ref={paletteDialog} role="dialog" aria-modal="true" aria-label="Command palette" className="floating-panel page-enter mb-8 w-full max-w-xl overflow-hidden">
        <div className="flex items-center gap-3 border-b border-border px-4"><Search size={18} className="text-brand"/><input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search modules…" className="h-14 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-quiet" aria-label="Search modules"/><Button variant="ghost" size="sm" onClick={() => {setPaletteOpen(false); paletteTrigger.current?.focus();}} aria-label="Close command palette">Esc</Button></div>
        <div className="p-2">{filtered.length ? filtered.map(({ href, icon: Icon, label, description }) => <Link key={href} href={href} onClick={() => setPaletteOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-muted"><Icon size={17} className="shrink-0 text-brand"/><span className="flex-1 text-sm">{label}</span><span className="hidden text-[13px] text-quiet sm:block">{description}</span></Link>) : <p className="px-3 py-6 text-center text-sm text-quiet">No matching modules</p>}</div>
      </div>
    </motion.div>}</AnimatePresence>
  </div>;
}
