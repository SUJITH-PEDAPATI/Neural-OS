"use client";

export type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
export type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> };
export type RecognitionError = { error: string };

export interface SpeechRecognitionSession {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionError) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface SpeechRecognitionProvider {
  isSupported(): boolean;
  create(): SpeechRecognitionSession | null;
}

type RecognitionConstructor = new () => SpeechRecognitionSession;
type RecognitionWindow = Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };

/** Browser adapter; alternative providers can implement the same boundary. */
export class BrowserSpeechRecognitionProvider implements SpeechRecognitionProvider {
  private api(): RecognitionConstructor | undefined {
    if (typeof window === "undefined") return undefined;
    const browser = window as RecognitionWindow;
    return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  }

  isSupported() { return Boolean(this.api()); }

  create() {
    const Recognition = this.api();
    return Recognition ? new Recognition() : null;
  }
}

export const browserSpeechRecognitionProvider = new BrowserSpeechRecognitionProvider();
