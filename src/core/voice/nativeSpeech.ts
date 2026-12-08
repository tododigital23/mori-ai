/**
 * In-app local ASR via macOS / WebKit Speech Recognition.
 * No cloud STT — stays inside MORI (Xiaozhi-style local voice).
 */

/** Minimal typings — WebKit SpeechRecognition is missing in some TS DOM libs. */
type SpeechRecResultLike = {
  isFinal: boolean;
  0?: { transcript?: string };
};

type SpeechRecEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecResultLike>;
};

type SpeechRecErrorEventLike = {
  error: string;
};

type SpeechRecLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: SpeechRecErrorEventLike) => void) | null;
  onresult: ((ev: SpeechRecEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type RecCtor = new () => SpeechRecLike;

function getSpeechRecognition(): RecCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecCtor;
    webkitSpeechRecognition?: RecCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function nativeSpeechAvailable(): boolean {
  return Boolean(getSpeechRecognition());
}

export type NativeSpeechHandlers = {
  onTranscript: (text: string, isFinal: boolean) => void;
  onListeningChange?: (listening: boolean) => void;
  onError?: (err: Error) => void;
};

/**
 * Continuous local dictation. Call stop() while TTS plays.
 */
export class NativeSpeechSession {
  private rec: SpeechRecLike | null = null;
  private wanted = false;
  private handlers: NativeSpeechHandlers;
  private lang: string;

  constructor(lang: string, handlers: NativeSpeechHandlers) {
    this.lang = lang || "es-ES";
    this.handlers = handlers;
  }

  start() {
    const Ctor = getSpeechRecognition();
    if (!Ctor) {
      this.handlers.onError?.(
        new Error(
          "Reconocimiento local no disponible en este WebView. Usa modo nube o instala el sidecar Xiaozhi.",
        ),
      );
      return;
    }
    this.wanted = true;
    this.rec = new Ctor();
    this.rec.lang = this.lang;
    this.rec.continuous = true;
    this.rec.interimResults = true;
    this.rec.maxAlternatives = 1;

    this.rec.onstart = () => this.handlers.onListeningChange?.(true);
    this.rec.onend = () => {
      // Soft restart — do NOT emit listening=false (that flickered island + Dock)
      if (!this.wanted) {
        this.handlers.onListeningChange?.(false);
        return;
      }
      window.setTimeout(() => {
        if (!this.wanted) return;
        try {
          this.rec?.start();
        } catch {
          // Session dead — recreate quietly without UI thrash
          try {
            this.start();
          } catch {
            // ignore
          }
        }
      }, 250);
    };
    this.rec.onerror = (ev) => {
      const err = ev.error;
      if (err === "no-speech" || err === "aborted") return;
      if (err === "not-allowed") {
        this.handlers.onError?.(
          new Error("Permiso de micrófono / dictado denegado para MORI."),
        );
        this.wanted = false;
        return;
      }
      // network errors on some builds — surface once
      if (err === "network") {
        this.handlers.onError?.(
          new Error(
            "Dictado del sistema falló (red). Prueba Sidecar Xiaozhi o modo nube.",
          ),
        );
      }
    };
    this.rec.onresult = (ev) => {
      let interim = "";
      let finalText = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        const piece = (r[0]?.transcript || "").trim();
        if (!piece) continue;
        if (r.isFinal) finalText += `${piece} `;
        else interim += `${piece} `;
      }
      finalText = finalText.trim();
      interim = interim.trim();
      if (finalText) this.handlers.onTranscript(finalText, true);
      else if (interim) this.handlers.onTranscript(interim, false);
    };

    try {
      this.rec.start();
    } catch (err) {
      this.handlers.onError?.(err as Error);
    }
  }

  stop() {
    this.wanted = false;
    try {
      this.rec?.stop();
    } catch {
      // ignore
    }
    try {
      this.rec?.abort();
    } catch {
      // ignore
    }
    this.rec = null;
    this.handlers.onListeningChange?.(false);
  }

  setLang(lang: string) {
    this.lang = lang;
  }
}
