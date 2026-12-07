"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { ArrowRight, Network } from "lucide-react";
import { supabaseConfigured } from "@/lib/config";
import { createClient } from "@/lib/supabase/client";
import { Button } from "./ui/button";

export function AuthForm({ mode, initialMessage = "" }: { mode: "login" | "register"; initialMessage?: string }) {
  const [message, setMessage] = useState(initialMessage);
  const [busy, setBusy] = useState(false);
  const isLogin = mode === "login";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabaseConfigured || busy) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    setBusy(true); setMessage("");
    try {
      const client = createClient();
      if (!client) throw new Error("Supabase is not configured.");
      const result = isLogin
        ? await client.auth.signInWithPassword({ email, password })
        : await client.auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}/auth/callback` } });
      if (result.error) throw result.error;
      if (result.data.session) {
        const { data: { session } } = await client.auth.getSession();
        if (!session) throw new Error("Your browser did not save the sign-in session. Allow cookies for this site and try again.");
        window.location.replace("/dashboard");
      }
      else if (isLogin) setMessage("Sign-in did not create a session. Please try again.");
      else setMessage("Account created. Check your email to confirm your address, then sign in.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Authentication failed. Please try again.");
    } finally { setBusy(false); }
  }

  return <main className="hero-field flex min-h-dvh items-center justify-center px-4 py-10"><div className="floating-panel w-full max-w-md p-6 sm:p-9">
    <Link href="/dashboard" prefetch={false} className="mb-8 inline-flex items-center gap-3 rounded-lg"><span className="grid size-10 place-items-center rounded-xl border border-primary/30 bg-primary/10 text-brand"><Network size={20}/></span><span className="text-sm font-semibold tracking-[.15em]">NEURAL<span className="text-brand">OS</span></span></Link>
    <h1>{isLogin ? "Sign in to your workspace" : "Create your account"}</h1><p className="mt-3 text-sm text-subtle">{isLogin ? "Enter the email and password for your NEURALOS account." : "Use your email to set up a NEURALOS account."}</p>
    {!supabaseConfigured ? <div role="status" className="mt-6 rounded-xl border border-warning/20 bg-warning/[.06] p-4 text-sm leading-relaxed text-warning"><div className="font-medium">Authentication setup required</div><p className="mb-0 mt-2 text-[13px] text-warning">Set <code className="text-warning">NEXT_PUBLIC_SUPABASE_URL</code> and <code className="text-warning">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> in <code>.env.local</code>, then restart the web app. Sign in and registration are disabled until configured.</p></div> : <form onSubmit={submit} className="mt-6 space-y-4">
      <label className="block text-[13px] text-subtle">Email address<input required name="email" type="email" autoComplete="username" className="mt-2 h-11 w-full rounded-lg border border-border bg-muted px-3 text-sm outline-none focus:border-primary/50"/></label>
      <label className="block text-[13px] text-subtle">Password<input required name="password" minLength={isLogin ? undefined : 8} type="password" autoComplete={isLogin ? "current-password" : "new-password"} className="mt-2 h-11 w-full rounded-lg border border-border bg-muted px-3 text-sm outline-none focus:border-primary/50"/></label>
      {message && <p role="status" className="rounded-lg border border-border bg-muted p-3 text-[13px] leading-relaxed text-subtle">{message}</p>}
      <Button type="submit" disabled={busy} className="w-full">{busy ? "Please wait…" : isLogin ? "Sign in" : "Create account"}<ArrowRight size={16}/></Button>
    </form>}
    <p className="mb-0 mt-6 text-center text-[13px] text-quiet">{isLogin ? "New to NEURALOS?" : "Already have an account?"} <Link className="text-brand hover:text-brand" href={isLogin ? "/register" : "/login"}>{isLogin ? "Create account" : "Sign in"}</Link></p>
  </div></main>;
}
