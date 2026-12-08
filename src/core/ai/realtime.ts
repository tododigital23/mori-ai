import type { MoriConfig } from "../types";
import { buildSystemPrompt } from "./personality";
import { resolveModelForTask } from "./models";
import { getAiProvider } from "./provider";
import { containsWakeCoaching } from "../voice/customVoice";

export type RealtimeHandlers = {
  onTranscript?: (text: string, role: "user" | "assistant") => void;
  onAssistantTextDelta?: (delta: string) => void;
  onSpeakingChange?: (speaking: boolean) => void;
  onListeningChange?: (listening: boolean) => void;
  onError?: (error: Error) => void;
  onStatus?: (status: string) => void;
};

/**
 * OpenAI Realtime speech-to-speech.
 * Uses ephemeral client_secrets (browser-safe). If anything fails, callers
 * must fall back to the classic STT → GPT-5.5 → TTS pipeline.
 */
export class RealtimeVoiceSession {
  private ws: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private playCtx: AudioContext | null = null;
  private playTime = 0;
  private handlers: RealtimeHandlers = {};
  private active = false;
  private assistantBuf = "";
  /** Sticky: once wake coaching is heard, drop the rest of this reply's audio. */
  private blockWakeNag = false;

  setHandlers(h: RealtimeHandlers) {
    this.handlers = { ...this.handlers, ...h };
  }

  isActive() {
    return this.active && this.ws?.readyState === WebSocket.OPEN;
  }

  async start(config: MoriConfig, memoryContext = "") {
    if (this.active) await this.stop();

    const provider = getAiProvider();
    const model = resolveModelForTask("realtime").id;
    this.handlers.onStatus?.("Creando sesión Realtime…");
    const secret = await provider.createRealtimeClientSecret(config, model);

    const url = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`;
    const ws = new WebSocket(url, [
      "realtime",
      `openai-insecure-api-key.${secret.value}`,
    ]);
    this.ws = ws;

    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(
        () => reject(new Error("Realtime: tiempo de espera agotado")),
        12_000,
      );
      ws.onopen = () => {
        window.clearTimeout(t);
        resolve();
      };
      ws.onerror = () => {
        window.clearTimeout(t);
        reject(
          new Error(
            "Realtime no disponible en este Mac/webview. Usa modo Clásico (STT → GPT-5.5 → TTS).",
          ),
        );
      };
      ws.onclose = (ev) => {
        window.clearTimeout(t);
        if (!this.active) {
          reject(
            new Error(
              `Realtime cerrado (${ev.code}). Usa modo Clásico en Ajustes.`,
            ),
          );
        }
      };
    });

    // Wait for session.created before updating / capturing mic
    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(
        () => reject(new Error("Realtime: sin session.created")),
        8_000,
      );
      ws.onmessage = (ev) => {
        const raw = String(ev.data);
        this.onEvent(raw);
        try {
          const msg = JSON.parse(raw) as { type?: string };
          if (msg.type === "session.created" || msg.type === "session.updated") {
            window.clearTimeout(t);
            resolve();
          }
          if (msg.type === "error") {
            window.clearTimeout(t);
            const err = (msg as { error?: { message?: string } }).error;
            reject(new Error(err?.message || "Realtime session error"));
          }
        } catch {
          // ignore
        }
      };
    });

    const instructions = buildSystemPrompt(config, memoryContext, "");
    // Keep session.update minimal — nested audio schemas change often
    this.send({
      type: "session.update",
      session: {
        instructions,
        voice: mapVoice(config.voice),
        turn_detection: {
          type: "server_vad",
          threshold: 0.5,
          prefix_padding_ms: 200,
          silence_duration_ms: 550,
        },
        input_audio_transcription: {
          model: "gpt-4o-mini-transcribe",
        },
      },
    });

    ws.onmessage = (ev) => this.onEvent(String(ev.data));
    ws.onclose = () => {
      this.active = false;
      this.handlers.onListeningChange?.(false);
      this.handlers.onStatus?.("Realtime cerrado");
    };

    await this.startMicCapture();
    this.active = true;
    this.handlers.onListeningChange?.(true);
    this.handlers.onStatus?.("Realtime activo");
  }

  async stop() {
    this.active = false;
    try {
      this.processor?.disconnect();
      this.silentGain?.disconnect();
    } catch {
      // ignore
    }
    this.processor = null;
    this.silentGain = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.audioCtx?.close();
    this.audioCtx = null;
    void this.playCtx?.close();
    this.playCtx = null;
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
    this.handlers.onListeningChange?.(false);
  }

  interrupt() {
    this.send({ type: "response.cancel" });
    // Drop any queued PCM so a cancelled wake-nag cannot keep playing
    try {
      void this.playCtx?.close();
    } catch {
      // ignore
    }
    this.playCtx = null;
    this.playTime = 0;
    this.handlers.onSpeakingChange?.(false);
  }

  /** Cancel mid-reply if the model starts coaching Activar / wake words. */
  private guardWakeCoaching() {
    if (this.blockWakeNag || !containsWakeCoaching(this.assistantBuf)) return;
    this.blockWakeNag = true;
    this.assistantBuf = "";
    this.interrupt();
  }

  private send(obj: Record<string, unknown>) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  private onEvent(raw: string) {
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(raw);
    } catch {
      return;
    }
    const type = String(ev.type || "");

    if (type === "error") {
      const err = ev.error as { message?: string } | undefined;
      this.handlers.onError?.(
        new Error(err?.message || "Error en Realtime OpenAI"),
      );
      return;
    }

    if (type === "conversation.item.input_audio_transcription.completed") {
      const transcript = String(ev.transcript || "").trim();
      if (transcript) this.handlers.onTranscript?.(transcript, "user");
    }

    if (
      type === "response.output_text.delta" ||
      type === "response.text.delta" ||
      type === "response.audio_transcript.delta" ||
      type === "response.output_audio_transcript.delta"
    ) {
      const delta = String(ev.delta || "");
      this.assistantBuf += delta;
      this.handlers.onAssistantTextDelta?.(delta);
      this.guardWakeCoaching();
    }

    if (
      type === "response.output_audio.delta" ||
      type === "response.audio.delta"
    ) {
      // Already cancelled for wake coaching — do not keep playing the nag
      if (this.blockWakeNag) return;
      const b64 = String(ev.delta || "");
      if (b64) {
        this.handlers.onSpeakingChange?.(true);
        void this.playPcm16(b64);
      }
    }

    if (
      type === "response.done" ||
      type === "response.output_audio.done" ||
      type === "response.audio.done"
    ) {
      if (this.assistantBuf.trim() && !this.blockWakeNag) {
        this.handlers.onTranscript?.(this.assistantBuf.trim(), "assistant");
      }
      this.assistantBuf = "";
      this.blockWakeNag = false;
      this.handlers.onSpeakingChange?.(false);
    }
  }

  private async startMicCapture() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    this.audioCtx = new AudioContext({ sampleRate: 24000 });
    if (this.audioCtx.state === "suspended") await this.audioCtx.resume();
    const source = this.audioCtx.createMediaStreamSource(this.stream);
    const processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
    this.processor = processor;
    // Mute local monitor — connecting to destination was feeding mic to speakers
    const gain = this.audioCtx.createGain();
    gain.gain.value = 0;
    this.silentGain = gain;

    processor.onaudioprocess = (e) => {
      if (!this.isActive()) return;
      const input = e.inputBuffer.getChannelData(0);
      const pcm = floatTo16BitPCM(input);
      this.send({
        type: "input_audio_buffer.append",
        audio: bufferToBase64(pcm),
      });
    };
    source.connect(processor);
    processor.connect(gain);
    gain.connect(this.audioCtx.destination);
  }

  private async playPcm16(b64: string) {
    if (!this.playCtx) {
      this.playCtx = new AudioContext({ sampleRate: 24000 });
      this.playTime = this.playCtx.currentTime;
    }
    if (this.playCtx.state === "suspended") await this.playCtx.resume();
    const ctx = this.playCtx;
    const bytes = base64ToBytes(b64);
    const samples = bytes.byteLength / 2;
    const buffer = ctx.createBuffer(1, samples, 24000);
    const channel = buffer.getChannelData(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < samples; i++) {
      channel[i] = view.getInt16(i * 2, true) / 0x8000;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const startAt = Math.max(this.playTime, ctx.currentTime);
    src.start(startAt);
    this.playTime = startAt + buffer.duration;
  }
}

function mapVoice(v: MoriConfig["voice"]): string {
  const map: Record<string, string> = {
    nova: "coral",
    shimmer: "ballad",
    alloy: "alloy",
    echo: "echo",
    fable: "verse",
    onyx: "ash",
  };
  return map[v] || "coral";
}

function floatTo16BitPCM(float32: Float32Array): ArrayBuffer {
  const buf = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export const realtimeVoice = new RealtimeVoiceSession();
