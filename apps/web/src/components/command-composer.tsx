"use client";

import { FormEvent, KeyboardEvent } from "react";
import Link from "next/link";
import { LoaderCircle, Mic, Paperclip, Send } from "lucide-react";
import { Button } from "@/components/ui/button";

type CommandComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => Promise<void> | void;
  isSubmitting?: boolean;
  disabled?: boolean;
  placeholder?: string;
  compact?: boolean;
  inputId?: string;
};

export function CommandComposer({ value, onChange, onSubmit, isSubmitting = false, disabled = false, placeholder = "Write a message…", compact = false, inputId }: CommandComposerProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value.trim() || isSubmitting || disabled) return;
    void onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return <form onSubmit={handleSubmit} className={`compose-field rounded-2xl border border-border bg-background/75 ${compact ? "p-3" : "p-4"}`}>
    <textarea id={inputId} value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={handleKeyDown} rows={compact ? 2 : 3} maxLength={20000} placeholder={placeholder} aria-label="Message NEURALOS" disabled={disabled || isSubmitting} className="max-h-48 w-full resize-y bg-transparent px-1 py-1 text-[15px] leading-relaxed outline-none placeholder:text-quiet disabled:opacity-60" />
    <div className="flex items-center justify-between gap-3 border-t border-border pt-2.5">
      <div className="flex items-center gap-1 text-[13px] text-quiet">
        <Link href="/knowledge" title="Upload to Knowledge Workspace" aria-label="Upload documents in Knowledge Workspace" className="flex min-h-9 items-center gap-1.5 rounded-lg px-2 hover:bg-muted hover:text-foreground"><Paperclip size={16}/><span className="hidden sm:inline">Attach</span></Link>
        <Link href="/voice" aria-label="Open voice input" className="flex min-h-9 items-center gap-1.5 rounded-lg px-2 hover:bg-muted hover:text-foreground"><Mic size={16}/><span className="hidden sm:inline">Voice</span></Link>
        <kbd className="ml-1 hidden rounded-md border border-border px-1.5 py-0.5 font-sans text-[12px] lg:inline" title="Enter to send, Shift+Enter for a new line">↵ Enter</kbd>
      </div>
      <Button type="submit" size="sm" disabled={disabled || isSubmitting || !value.trim()}>{isSubmitting ? <LoaderCircle size={14} className="animate-spin"/> : <Send size={14}/>}<span>{isSubmitting ? "Thinking…" : "Send"}</span></Button>
    </div>
  </form>;
}
