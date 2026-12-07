"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useId } from "react";
import { useTheme } from "./theme-provider";

const options = [
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
] as const;

export function ThemeSelector({ compact = false }: { compact?: boolean }) {
  const { preference, setPreference } = useTheme();
  const id = useId();
  return <fieldset aria-label="Appearance" className="grid min-w-0 grid-cols-3 gap-1 rounded-xl border border-border bg-muted p-1">
    {options.map(({ value, label, icon: Icon }) => (
      <label key={value} className="relative min-w-0 cursor-pointer">
        <input className="peer sr-only" type="radio" name={id} value={value} checked={preference === value} onChange={() => setPreference(value)} />
        <span className="flex min-h-9 items-center justify-center gap-2 rounded-lg border border-transparent px-2 text-[13px] font-medium text-subtle transition-colors hover:text-foreground peer-checked:border-border peer-checked:bg-elevated peer-checked:text-brand peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-primary">
          <Icon size={16} strokeWidth={1.8} aria-hidden="true" /><span className={compact ? "sr-only" : ""}>{label}</span>
        </span>
      </label>
    ))}
  </fieldset>;
}
