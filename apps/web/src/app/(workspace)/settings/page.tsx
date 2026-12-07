import { PanelTop, Settings2 } from "lucide-react";
import { ThemeSelector } from "@/components/theme-selector";

export default function SettingsPage() {
  return <div className="shell-grid page-gutter min-h-[calc(100dvh-66px)] py-9">
    <div className="mx-auto max-w-6xl">
      <div className="mb-8">
        <span className="mb-4 grid size-11 place-items-center rounded-xl border border-primary/25 bg-primary/10 text-brand"><Settings2 size={21}/></span>
        <h1>Settings</h1>
        <p className="mt-3 text-subtle">Manage how NEURALOS appears on this device.</p>
      </div>
      <section className="panel grid gap-6 p-5 sm:p-7 lg:grid-cols-[1fr_.75fr]" aria-labelledby="appearance-title">
        <div className="min-w-0">
          <h2 id="appearance-title" className="section-title">Appearance</h2>
          <p className="mb-5 mt-2 max-w-md text-sm text-subtle">Choose a theme for this browser, or let NEURALOS follow your system appearance.</p>
          <div className="max-w-sm"><ThemeSelector/></div>
        </div>
        <div className="hero-field self-center rounded-xl border border-border p-4" aria-label="Theme preview" role="img">
          <div className="flex gap-2 text-[13px] font-medium text-brand"><PanelTop size={17}/> Theme preview</div>
          <div aria-hidden="true" className="mt-3 grid grid-cols-[30%_1fr] gap-2 rounded-lg border border-border bg-background p-2">
            <div className="space-y-2 rounded-md bg-muted p-2"><div className="h-2 rounded bg-primary/45"/><div className="h-2 rounded bg-border-strong"/><div className="h-2 rounded bg-border-strong"/></div>
            <div className="space-y-2 rounded-md bg-surface p-2"><div className="h-2 w-2/3 rounded bg-foreground/40"/><div className="h-2 w-1/2 rounded bg-border-strong"/><div className="h-5 w-1/3 rounded bg-primary/65"/></div>
          </div>
        </div>
      </section>
    </div>
  </div>;
}
