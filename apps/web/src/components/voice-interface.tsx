"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AudioLines, LoaderCircle, Mic, MicOff, Pause, Play, Send, Square, Volume2 } from "lucide-react";
import type { Conversation, Message } from "@neuralos/shared-types";
import { useWorkspace } from "@/components/workspace-provider";
import { ApiError, api } from "@/lib/api";
import { browserSpeechRecognitionProvider, type SpeechRecognitionSession } from "@/lib/speech-recognition";
import { Button } from "@/components/ui/button";
import NeuralCore from "@/components/neural-core";

type Phase = "idle" | "listening" | "processing" | "speaking" | "paused" | "error";

const settingKey = "neuralos:voice-settings";
const languages = [{ code: "en-US", name: "English (US)" }, { code: "en-GB", name: "English (UK)" }, { code: "hi-IN", name: "Hindi" }, { code: "es-ES", name: "Spanish" }, { code: "fr-FR", name: "French" }];

export function VoiceInterface() {
  const { workspace, loading: workspaceLoading } = useWorkspace();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [transcript, setTranscript] = useState("");
  const [interim, setInterim] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [supported, setSupported] = useState<boolean | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const [language, setLanguage] = useState("en-US");
  const [rate, setRate] = useState(1);
  const [pitch, setPitch] = useState(1);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceName, setVoiceName] = useState("");
  const [speakingMessage, setSpeakingMessage] = useState("");
  const recognitionRef = useRef<SpeechRecognitionSession | null>(null);
  const submittedRef = useRef(false);
  const skipNextConversationLoad = useRef(false);

  useEffect(() => {
    setSupported(browserSpeechRecognitionProvider.isSupported());
    try {
      const saved = window.localStorage.getItem(settingKey);
      if (saved) {
        const settings = JSON.parse(saved) as { autoSpeak?: boolean; language?: string; rate?: number; pitch?: number; voiceName?: string };
        setAutoSpeak(settings.autoSpeak === true); setLanguage(settings.language ?? "en-US");
        setRate(settings.rate ?? 1); setPitch(settings.pitch ?? 1); setVoiceName(settings.voiceName ?? "");
      }
    } catch { /* Invalid local preferences fall back to safe defaults. */ }
    const updateVoices = () => setVoices(window.speechSynthesis?.getVoices() ?? []);
    updateVoices();
    window.speechSynthesis?.addEventListener("voiceschanged", updateVoices);
    return () => {
      recognitionRef.current?.abort();
      window.speechSynthesis?.removeEventListener("voiceschanged", updateVoices);
      window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem(settingKey, JSON.stringify({ autoSpeak, language, rate, pitch, voiceName })); } catch { /* Preferences remain usable for this session. */ }
  }, [autoSpeak, language, rate, pitch, voiceName]);

  useEffect(() => {
    if (!workspace) { setConversationsLoading(false); return; }
    let active = true;
    setConversationsLoading(true);
    api.conversations(workspace.id).then((items) => {
      if (!active) return;
      setConversations(items);
      const savedId = window.localStorage.getItem(`neuralos:conversation-id:${workspace.id}`);
      const selected = items.find((item) => item.id === savedId) ?? items[0];
      if (selected) setConversationId(selected.id);
    }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not load conversations."))
      .finally(() => { if (active) setConversationsLoading(false); });
    return () => { active = false; };
  }, [workspace]);

  useEffect(() => {
    if (!conversationId) { setMessages([]); return; }
    if (skipNextConversationLoad.current) { skipNextConversationLoad.current = false; return; }
    let active = true;
    api.messages(conversationId).then((items) => { if (active) setMessages(items); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load conversation history."); });
    return () => { active = false; };
  }, [conversationId]);

  const stopSpeaking = useCallback(() => {
    window.speechSynthesis?.cancel(); setSpeakingMessage("");
    setPhase((current) => current === "speaking" ? "idle" : current);
  }, []);

  const speak = useCallback((message: Message) => {
    if (!window.speechSynthesis) { setError("Speech output is unavailable in this browser."); return; }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(message.content);
    utterance.lang = language; utterance.rate = rate; utterance.pitch = pitch;
    const selectedVoice = voices.find((voice) => voice.name === voiceName) ?? voices.find((voice) => voice.lang === language);
    if (selectedVoice) utterance.voice = selectedVoice;
    utterance.onstart = () => { setError(""); setPhase("speaking"); setSpeakingMessage(message.id); };
    utterance.onend = () => { setPhase("idle"); setSpeakingMessage(""); };
    utterance.onpause = () => setPhase("paused");
    utterance.onresume = () => setPhase("speaking");
    utterance.onerror = () => { setPhase("idle"); setSpeakingMessage(""); setError("The browser could not play this response. You can try again or read it below."); };
    window.speechSynthesis.speak(utterance);
  }, [language, pitch, rate, voiceName, voices]);

  async function startListening() {
    const recognition = browserSpeechRecognitionProvider.create();
    if (!recognition) { setSupported(false); return; }
    stopSpeaking(); setError(""); setNotice(""); setTranscript(""); setInterim(""); submittedRef.current = false;
    recognition.lang = language; recognition.continuous = false; recognition.interimResults = true;
    recognition.onresult = (event) => {
      let finalText = ""; let liveText = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const item = event.results[index];
        if (item.isFinal) finalText += item[0].transcript; else liveText += item[0].transcript;
      }
      if (finalText) setTranscript((previous) => `${previous} ${finalText}`.trim());
      setInterim(liveText);
    };
    recognition.onerror = (event) => {
      setPhase("error");
      setError(event.error === "not-allowed" || event.error === "service-not-allowed"
        ? "Microphone permission was denied. Allow microphone access in your browser settings, then try again."
        : event.error === "no-speech" ? "No speech was detected. Check your microphone and try again."
          : `Speech recognition stopped (${event.error}). You can edit the transcript or type a message.`);
    };
    recognition.onend = () => { recognitionRef.current = null; setInterim(""); setPhase((current) => current === "listening" ? "idle" : current); };
    recognitionRef.current = recognition;
    try { recognition.start(); setPhase("listening"); }
    catch { recognitionRef.current = null; setPhase("error"); setError("Microphone could not be started. Check browser permission and try again."); }
  }

  async function submitTranscript() {
    const content = transcript.trim();
    if (!content || submittedRef.current || phase === "processing") return;
    submittedRef.current = true; stopSpeaking(); setPhase("processing"); setError(""); setNotice("");
    try {
      let id = conversationId;
      let createdConversation: Conversation | null = null;
      if (!id) {
        if (!workspace) throw new Error("Select a workspace before starting a conversation.");
        const created = await api.createConversation(workspace.id, content.slice(0, 70));
        id = created.id; createdConversation = created; setConversations((current) => [created, ...current]);
      }
      const pair = await api.sendMessage(id, content);
      setMessages((current) => [...current, pair.user_message, pair.assistant_message]);
      if (createdConversation && workspace) {
        skipNextConversationLoad.current = true;
        setConversationId(id);
        window.localStorage.setItem(`neuralos:conversation-id:${workspace.id}`, id);
      }
      setTranscript(""); setNotice("Message sent through your saved conversation.");
      setPhase("idle"); submittedRef.current = false;
      if (autoSpeak && voiceMode) speak(pair.assistant_message);
    } catch (cause) {
      setPhase("error"); submittedRef.current = false;
      setError(cause instanceof ApiError ? cause.message : cause instanceof Error ? cause.message : "The message could not be sent.");
    }
  }

  function cancelListening() {
    recognitionRef.current?.abort(); recognitionRef.current = null; setInterim(""); setTranscript(""); setPhase("idle"); setError("");
  }

  const latestAssistant = [...messages].reverse().find((message) => message.role === "assistant");
  const speechUnavailable = typeof window !== "undefined" && !window.speechSynthesis;

  return <div className="mx-auto max-w-6xl space-y-6 px-4 py-7 md:px-8">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[.2em] text-brand"><AudioLines size={14}/> Voice Interface</div><h1 className="mt-2 font-semibold tracking-tight">Speak naturally. Stay in context.</h1><p className="mt-2 max-w-xl text-sm leading-relaxed text-quiet">Voice messages use your normal saved conversation and the same NEURALOS chat pipeline. Microphone access starts only when you press the button.</p></div>
      <label className="flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-[13px] text-subtle"><span>Conversation</span><select aria-label="Saved conversation" value={conversationId} onChange={(event) => { setConversationId(event.target.value); if (workspace && event.target.value) window.localStorage.setItem(`neuralos:conversation-id:${workspace.id}`, event.target.value); }} className="min-w-0 max-w-[min(46vw,220px)] bg-transparent text-foreground outline-none"><option value="" className="bg-elevated">New conversation</option>{conversations.map((item) => <option className="bg-elevated" key={item.id} value={item.id}>{item.title}</option>)}</select></label></div>

    <div className="grid gap-5 lg:grid-cols-[1.2fr_.8fr]">
      <section className="panel p-5 md:p-7" aria-label="Voice input">
        <div className="flex items-center justify-between"><div><h2 className="section-title">Voice command</h2><p className="mt-1 text-[13px] text-quiet">{phase === "listening" ? "Listening for speech…" : phase === "processing" ? "Sending to your conversation…" : "Press the microphone when you are ready."}</p></div><span className={`rounded-full px-2.5 py-1 text-[13px] uppercase tracking-wide ${phase === "listening" ? "bg-danger/10 text-danger" : phase === "processing" ? "bg-primary/10 text-brand" : "bg-muted text-quiet"}`}>{phase}</span></div>
        <div className="hero-field relative my-4 rounded-2xl border border-border py-4">
          <div className="relative mx-auto h-52 max-w-xs"><NeuralCore status={phase === "paused" ? "idle" : phase}/></div>
          <button type="button" aria-label={phase === "listening" ? "Stop listening" : "Start microphone"}
            onClick={() => phase === "listening" ? recognitionRef.current?.stop() : void startListening()}
            disabled={!supported || workspaceLoading || phase === "processing"}
            className="absolute left-1/2 top-[6.5rem] grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-primary/40 bg-elevated/90 text-brand shadow-lg transition-colors hover:bg-elevated disabled:cursor-not-allowed disabled:opacity-50">
            <Mic size={23}/>
          </button>
          <div className={`voice-wave mx-auto flex h-7 items-center justify-center gap-1 text-accent ${phase === "listening" || phase === "speaking" ? "voice-wave-active" : ""}`} aria-hidden="true">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((bar) => <span key={bar} className="h-4 w-1 rounded-full bg-current" style={{ animationDelay: `-${bar * 75}ms` }}/>)}
          </div>
          <p className="mt-1 text-center text-[13px] text-subtle">{phase === "listening" ? "Recording indicator active" : phase === "speaking" ? "Playing response" : "Microphone is off"}</p>
        </div>
        {phase === "listening" && <p className="mb-4 text-center text-[13px] text-danger" role="status">Microphone is actively listening. Press Stop listening to finish.</p>}
        {supported === false && <p className="mb-4 rounded-lg border border-warning/15 bg-warning/[.04] p-3 text-[13px] leading-relaxed text-warning">Speech recognition is not supported by this browser. Type below to use the same conversation and chat pipeline.</p>}
        {supported && <p className="mb-4 rounded-lg border border-border bg-muted p-3 text-[13px] leading-relaxed text-quiet">The browser manages its built-in speech recognition and may process audio through its own service. NEURALOS does not save audio; recognized text is stored only after you submit it.</p>}
        <label htmlFor="voice-transcript" className="mb-2 block text-[13px] font-medium text-subtle">Transcript <span className="font-normal text-quiet">· review or edit before sending</span></label>
        <textarea id="voice-transcript" value={`${transcript}${interim ? `${transcript ? " " : ""}${interim}` : ""}`} onChange={(event) => { setTranscript(event.target.value); setInterim(""); }} rows={4} maxLength={20000} placeholder="Your recognized words will appear here. You can also type a message…" className="w-full resize-y rounded-xl border border-border bg-background px-3 py-3 text-sm leading-relaxed outline-none placeholder:text-quiet focus:border-primary/35" onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") void submitTranscript(); }}/>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><div className="flex gap-2">{phase === "listening" && <Button variant="outline" size="sm" onClick={cancelListening}><MicOff size={14}/>Cancel</Button>}{phase === "error" && supported && <Button variant="outline" size="sm" onClick={() => void startListening()}><Mic size={14}/>Retry recognition</Button>}</div><Button size="sm" disabled={!transcript.trim() || phase === "processing" || conversationsLoading} onClick={() => void submitTranscript()}>{phase === "processing" ? <LoaderCircle size={14} className="animate-spin"/> : <Send size={14}/>} Send to conversation</Button></div>
        {error && <p role="alert" className="mt-3 rounded-lg border border-danger/15 bg-danger/[.04] p-3 text-[13px] leading-relaxed text-danger">{error}</p>}{notice && <p role="status" className="mt-3 text-[13px] text-success">{notice}</p>}
      </section>

      <section className="panel p-5 md:p-6" aria-label="Voice settings"><div className="flex items-center gap-2"><Volume2 size={15} className="text-brand"/><h2 className="section-title">Voice settings</h2></div><div className="mt-5 space-y-4">
        <label className="flex items-center justify-between gap-3 text-[13px] text-subtle">Automatic speech output <input aria-label="Enable automatic speech output" type="checkbox" checked={autoSpeak} onChange={(event) => setAutoSpeak(event.target.checked)} className="accent-primary"/></label>
        <label className="flex items-center justify-between gap-3 text-[13px] text-subtle">Voice conversation mode <input aria-label="Enable voice conversation mode" type="checkbox" checked={voiceMode} onChange={(event) => setVoiceMode(event.target.checked)} className="accent-primary"/></label>
        <p className="-mt-2 text-[13px] leading-relaxed text-quiet">Mode is explicit and never starts another recording. Automatic playback is off by default.</p>
        <label className="block text-[13px] text-subtle">Language<select aria-label="Speech language" value={language} onChange={(event) => setLanguage(event.target.value)} className="mt-2 h-9 w-full rounded-lg border border-border bg-elevated px-2 text-[13px] outline-none">{languages.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}</select></label>
        <label className="block text-[13px] text-subtle">Output voice<select aria-label="Speech output voice" value={voiceName} onChange={(event) => setVoiceName(event.target.value)} className="mt-2 h-9 w-full rounded-lg border border-border bg-elevated px-2 text-[13px] outline-none"><option value="">Default browser voice</option>{voices.map((voice) => <option key={`${voice.name}-${voice.lang}`} value={voice.name}>{voice.name} · {voice.lang}</option>)}</select></label>
        <label className="block text-[13px] text-subtle">Speech rate <span className="float-right text-quiet">{rate.toFixed(1)}×</span><input aria-label="Speech rate" type="range" min="0.5" max="2" step="0.1" value={rate} onChange={(event) => setRate(Number(event.target.value))} className="mt-2 w-full accent-primary"/></label>
        <label className="block text-[13px] text-subtle">Pitch <span className="float-right text-quiet">{pitch.toFixed(1)}</span><input aria-label="Speech pitch" type="range" min="0" max="2" step="0.1" value={pitch} onChange={(event) => setPitch(Number(event.target.value))} className="mt-2 w-full accent-primary"/></label>
        {(voices.length === 0 || speechUnavailable) && <p className="text-[13px] leading-relaxed text-warning">Browser speech synthesis is unavailable or has no voices loaded. You can still read every response.</p>}
      </div></section>
    </div>

    <section className="panel p-5 md:p-6" aria-label="Conversation response"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="section-title">Conversation response</h2><p className="mt-1 text-[13px] text-quiet">{conversationId ? "Saved conversation history" : "A saved conversation will be created when you send your first message."}</p></div><div className="flex gap-2">{latestAssistant && <Button variant="outline" size="sm" disabled={speechUnavailable} onClick={() => { if (speakingMessage === latestAssistant.id && phase === "speaking") window.speechSynthesis.pause(); else if (speakingMessage === latestAssistant.id && phase === "paused") window.speechSynthesis.resume(); else speak(latestAssistant); }}>{speakingMessage === latestAssistant.id && phase === "speaking" ? <Pause size={13}/> : <Play size={13}/>} {speakingMessage === latestAssistant.id && phase === "speaking" ? "Pause" : speakingMessage === latestAssistant.id && phase === "paused" ? "Resume" : "Speak latest"}</Button>}{(phase === "speaking" || phase === "paused") && <Button variant="ghost" size="sm" onClick={stopSpeaking}><Square size={13}/>Stop</Button>}</div></div>
      <div className="mt-5 max-h-[440px] space-y-3 overflow-y-auto">{messages.length === 0 ? <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-[13px] text-quiet">No messages in this conversation yet.</p> : messages.slice(-12).map((message) => <article key={message.id} className={`rounded-xl border p-4 ${message.role === "assistant" ? "border-primary/10 bg-primary/[.035]" : "border-border bg-muted"}`}><div className="mb-2 flex items-center justify-between text-[13px] uppercase tracking-wider text-quiet"><span>{message.role === "assistant" ? "NEURALOS" : "You"}</span>{message.role === "assistant" && <button aria-label="Speak this assistant response" onClick={() => speak(message)} className="rounded p-1 text-brand hover:bg-muted"><Volume2 size={14}/></button>}</div><p className="mb-0 whitespace-pre-wrap text-sm leading-relaxed text-foreground">{message.content}</p></article>)}</div>
    </section>
  </div>;
}
