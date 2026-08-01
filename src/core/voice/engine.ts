import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { MoriConfig } from "../types";
import { synthesizeElevenLabs, toSpokenText } from "./customVoice";
import { buildLexicon } from "./intelligence/correct";
import { lexiconPromptHint } from "./intelligence/dictionary";
import { cleanTranscript } from "./transcriptFilter";

export type VoiceListener = {
  onAmplitude?: (value: number) => void;
  onTranscript?: (text: string) => void;
  onError?: (error: Error) => void;
  onListeningChange?: (listening: boolean) => void;
  onSpeakingChange?: (speaking: boolean) => void;
};

/**
 * Hands-free mic with VAD + MediaRecorder (reliable on WKWebView/Tauri).
 */
export class VoiceEngine {
  private stream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private vadRaf = 0;
  private vadTimer: ReturnType<typeof setTimeout> | null = null;
  private lipRaf = 0;
  private currentAudio: HTMLAudioElement | null = null;
  private playCtx: AudioContext | null = null;
  private listeners: VoiceListener = {};
  private alwaysOn = false;
  private speaking = false;
  private ignoreInput = false;
  private inUtterance = false;
  private silenceMs = 0;
  private speechMs = 0;
  private lastTick = 0;
  private config: MoriConfig | null = null;
  private mime = "audio/webm";
  private processing = false;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private peakRms = 0;
  private utteranceStartedAt = 0;
  private cooldownUntil = 0;

  setListeners(listeners: VoiceListener) {
    this.listeners = { ...this.listeners, ...listeners };
  }

  isSpeaking() {
    return this.speaking;
  }

  isAlwaysOn() {
    return this.alwaysOn;
  }

  async startAlwaysOn(config: MoriConfig) {
    this.config = config;
    this.alwaysOn = true;
    this.ignoreInput = false;
    this.processing = false;
    this.cooldownUntil = 0;
    await this.ensureMic();
    this.startWatchdog();
    this.listeners.onListeningChange?.(true);
  }

  stopAlwaysOn() {
    this.alwaysOn = false;
    this.ignoreInput = false;
    this.stopUtterance(false);
    this.stopWatchdog();
    this.cleanupStream();
    this.listeners.onListeningChange?.(false);
  }

  pauseListening() {
    this.ignoreInput = true;
    this.stopUtterance(false);
  }

  resumeListening() {
    if (!this.alwaysOn) return;
    this.ignoreInput = false;
    this.processing = false;
    this.silenceMs = 0;
    this.speechMs = 0;
    this.peakRms = 0;
    this.cooldownUntil = 0;
    void this.ensureMic()
      .then(() => this.listeners.onListeningChange?.(true))
      .catch((err) => this.listeners.onError?.(err as Error));
  }

  forceWakeWordListen(config?: MoriConfig) {
    if (config) this.config = config;
    this.alwaysOn = true;
    this.ignoreInput = false;
    this.processing = false;
    this.speaking = false;
    this.cooldownUntil = 0;
    this.silenceMs = 0;
    this.speechMs = 0;
    this.stopUtterance(false);
    this.startWatchdog();
    void this.ensureMic()
      .then(() => this.listeners.onListeningChange?.(true))
      .catch((err) => this.listeners.onError?.(err as Error));
  }

  async startListening(config: MoriConfig, _continuous = false) {
    this.config = config;
    if (this.speaking) this.stopSpeaking();
    await this.ensureMic();
    this.ignoreInput = false;
    this.startUtterance();
    this.listeners.onListeningChange?.(true);
    setTimeout(() => {
      if (this.inUtterance && !this.alwaysOn) this.stopUtterance(true);
    }, 15000);
  }

  stopListening() {
    this.stopUtterance(true);
  }

  async speak(config: MoriConfig, text: string) {
    const spoken = toSpokenText(text);
    if (!spoken) {
      this.resumeListening();
      return;
    }

    this.pauseListening();
    this.stopSpeaking();
    this.speaking = true;
    this.ignoreInput = true;
    this.listeners.onSpeakingChange?.(true);

    // Only unstick if synthesize/play hangs — never cut mid-sentence early
    const hardCapMs = Math.min(90_000, 15_000 + spoken.length * 80);
    const safety = setTimeout(() => {
      if (!this.speaking) return;
      this.stopSpeaking();
      this.cooldownUntil = performance.now() + 400;
      this.resumeListening();
    }, hardCapMs);

    try {
      const url = await Promise.race([
        this.synthesizeToUrl(config, spoken),
        new Promise<string>((_, rej) =>
          setTimeout(() => rej(new Error("TTS timeout")), 8000),
        ),
      ]);
      // Stay muted to own voice until playback fully ends
      this.ignoreInput = true;
      this.speaking = true;
      await this.playLoud(url);
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    } catch (err) {
      this.listeners.onError?.(err as Error);
    } finally {
      clearTimeout(safety);
      cancelAnimationFrame(this.lipRaf);
      this.speaking = false;
      this.currentAudio = null;
      this.listeners.onAmplitude?.(0);
      this.listeners.onSpeakingChange?.(false);
      this.cooldownUntil = performance.now() + 550;
      this.resumeListening();
    }
  }

  private async playLoud(url: string) {
    const audio = new Audio(url);
    audio.volume = 1;
    this.currentAudio = audio;

    let t = 0;
    const tick = () => {
      if (!this.speaking) return;
      t += 0.18;
      this.listeners.onAmplitude?.(0.3 + Math.abs(Math.sin(t)) * 0.6);
      this.lipRaf = requestAnimationFrame(tick);
    };
    tick();

    try {
      if (!this.playCtx || this.playCtx.state === "closed") {
        this.playCtx = new AudioContext();
      }
      if (this.playCtx.state === "suspended") await this.playCtx.resume();
      const src = this.playCtx.createMediaElementSource(audio);
      const gain = this.playCtx.createGain();
      gain.gain.value = 2.0;
      src.connect(gain);
      gain.connect(this.playCtx.destination);
      await new Promise<void>((resolve, reject) => {
        audio.onended = () => {
          try {
            src.disconnect();
            gain.disconnect();
          } catch {
            // ignore
          }
          resolve();
        };
        audio.onerror = () => reject(new Error("Audio playback failed"));
        void audio.play().catch(reject);
      });
    } catch {
      // Fallback without WebAudio gain
      await new Promise<void>((resolve, reject) => {
        audio.onended = () => resolve();
        audio.onerror = () => reject(new Error("Audio playback failed"));
        void audio.play().catch(reject);
      });
    }
  }

  stopSpeaking() {
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio = null;
    }
    cancelAnimationFrame(this.lipRaf);
    this.speaking = false;
    this.listeners.onAmplitude?.(0);
    this.listeners.onSpeakingChange?.(false);
  }

  private async synthesizeToUrl(config: MoriConfig, spoken: string): Promise<string> {
    if (config.ttsProvider === "openai" && config.apiKey) {
      return this.openaiTts(config, spoken);
    }

    if (
      config.ttsProvider === "elevenlabs" &&
      config.elevenLabsApiKey &&
      config.elevenLabsVoiceId
    ) {
      const buf = await synthesizeElevenLabs(config, spoken);
      return URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" }));
    }

    if (
      config.ttsProvider === "local" ||
      config.ttsProvider === "file" ||
      !config.apiKey
    ) {
      try {
        const path = await invoke<string>("synthesize_local_tts", {
          text: spoken,
          voice: config.localTtsVoice || "es-ES-XimenaNeural",
        });
        return convertFileSrc(path);
      } catch {
        if (config.apiKey) return this.openaiTts(config, spoken);
        throw new Error("No pude sintetizar voz local");
      }
    }

    if (config.apiKey) return this.openaiTts(config, spoken);

    const path = await invoke<string>("synthesize_local_tts", {
      text: spoken,
      voice: config.localTtsVoice || "es-ES-XimenaNeural",
    });
    return convertFileSrc(path);
  }

  private async openaiTts(config: MoriConfig, spoken: string): Promise<string> {
    const res = await fetch(`${config.baseUrl.replace(/\/$/, "")}/audio/speech`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        // tts-1 is much faster than tts-1-hd; better for live conversation
        model: "tts-1",
        voice: config.voice || "nova",
        input: spoken,
        speed: 1.05,
      }),
    });
    if (!res.ok) throw new Error(`TTS error ${res.status}`);
    const buf = await res.arrayBuffer();
    return URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" }));
  }

  private startWatchdog() {
    this.stopWatchdog();
    this.watchdog = setInterval(() => {
      if (!this.alwaysOn) return;
      if (this.audioCtx?.state === "suspended") void this.audioCtx.resume();
      const tracks = this.stream?.getAudioTracks() ?? [];
      for (const t of tracks) {
        if (t.readyState === "ended") {
          this.cleanupStream();
          break;
        }
      }
      if (!this.stream || !this.analyser) {
        void this.ensureMic().catch(() => undefined);
        return;
      }
      if (this.vadRaf === 0) {
        this.lastTick = performance.now();
        this.loopVad();
      }
      // Unstick mute only if truly idle (never while TTS audio element is alive)
      if (
        this.ignoreInput &&
        !this.speaking &&
        !this.processing &&
        !this.currentAudio
      ) {
        this.ignoreInput = false;
      }
    }, 2000);
  }

  private stopWatchdog() {
    if (this.watchdog) {
      clearInterval(this.watchdog);
      this.watchdog = null;
    }
  }

  private async ensureMic() {
    if (this.stream && this.analyser) {
      if (this.audioCtx?.state === "suspended") await this.audioCtx.resume();
      if (this.vadRaf === 0) {
        this.lastTick = performance.now();
        this.loopVad();
      }
      return;
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });

    this.mime = MediaRecorder.isTypeSupported("audio/mp4")
      ? "audio/mp4"
      : MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";

    this.audioCtx = new AudioContext();
    const source = this.audioCtx.createMediaStreamSource(this.stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 1024;
    source.connect(this.analyser);
    this.lastTick = performance.now();
    this.loopVad();
  }

  private loopVad() {
    this.vadTimer = null;
    if (!this.analyser) {
      this.vadRaf = 0;
      return;
    }

    const data = new Uint8Array(this.analyser.fftSize);
    const now = performance.now();
    const dt = Math.min(100, now - this.lastTick);
    this.lastTick = now;

    this.analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / data.length);
    this.listeners.onAmplitude?.(
      this.inUtterance || this.speaking
        ? Math.min(1, rms * 5)
        : Math.max(0.04, Math.min(1, rms * 4)),
    );

    // Aggressive endpointing — cut lag after you finish speaking
    const SPEECH_THRESHOLD = 0.026;
    const START_HOLD_MS = 80;
    const SILENCE_END_MS = 600;
    const MIN_SPEECH_MS = 200;
    const MAX_UTTERANCE_MS = 18_000;
    const cooling = now < this.cooldownUntil;

    if (
      this.alwaysOn &&
      !this.ignoreInput &&
      !this.speaking &&
      !this.processing &&
      !cooling
    ) {
      if (rms >= SPEECH_THRESHOLD) {
        this.speechMs += dt;
        this.silenceMs = 0;
        if (this.inUtterance) {
          this.peakRms = Math.max(this.peakRms, rms);
        } else if (this.speechMs >= START_HOLD_MS) {
          this.startUtterance();
          this.peakRms = rms;
        }
      } else if (this.inUtterance) {
        this.silenceMs += dt;
        const elapsed = now - this.utteranceStartedAt;
        const hadVoice = this.peakRms >= 0.03;
        if (
          (this.silenceMs >= SILENCE_END_MS &&
            this.speechMs >= MIN_SPEECH_MS &&
            hadVoice) ||
          elapsed >= MAX_UTTERANCE_MS
        ) {
          this.stopUtterance(true);
        }
      } else {
        this.speechMs = Math.max(0, this.speechMs - dt);
        this.silenceMs = 0;
      }
    }

    // Do NOT barge-in on mic energy while TTS plays — speaker echo was cutting her off.

    this.vadRaf = 1;
    this.vadTimer = setTimeout(() => this.loopVad(), 33);
  }

  private startUtterance() {
    if (!this.stream || this.inUtterance) return;
    this.chunks = [];
    this.inUtterance = true;
    this.silenceMs = 0;
    this.peakRms = 0;
    this.utteranceStartedAt = performance.now();

    try {
      this.mediaRecorder = new MediaRecorder(this.stream, {
        mimeType: this.mime,
        audioBitsPerSecond: 128000,
      });
    } catch {
      try {
        this.mediaRecorder = new MediaRecorder(this.stream, { mimeType: this.mime });
      } catch {
        this.mediaRecorder = new MediaRecorder(this.stream);
      }
    }

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.mediaRecorder.start(100);
    this.listeners.onListeningChange?.(true);
  }

  private stopUtterance(transcribe: boolean) {
    if (!this.inUtterance || !this.mediaRecorder) {
      this.inUtterance = false;
      return;
    }

    const recorder = this.mediaRecorder;
    const peak = this.peakRms;
    const speechMs = this.speechMs;
    this.inUtterance = false;
    this.speechMs = 0;
    this.silenceMs = 0;

    recorder.onstop = async () => {
      const type = recorder.mimeType || this.mime;
      const blob = new Blob(this.chunks, { type });
      this.chunks = [];
      this.mediaRecorder = null;

      const tooSmall = blob.size < 800;
      const tooQuiet = peak > 0 && peak < 0.012;
      const tooShort = speechMs < 160;
      if (!transcribe || tooSmall || tooQuiet || tooShort || !this.config) {
        this.ignoreInput = false;
        this.processing = false;
        this.resumeListening();
        return;
      }

      this.processing = true;
      this.ignoreInput = true;
      try {
        const text = await this.transcribe(this.config, blob, type);
        const cleaned = cleanTranscript(text);
        if (cleaned) {
          this.cooldownUntil = performance.now() + 250;
          this.listeners.onTranscript?.(cleaned);
        } else {
          this.ignoreInput = false;
          this.resumeListening();
        }
      } catch (err) {
        this.listeners.onError?.(err as Error);
        this.ignoreInput = false;
        this.resumeListening();
      } finally {
        this.processing = false;
      }
    };

    if (recorder.state !== "inactive") recorder.stop();
  }

  private cleanupStream() {
    cancelAnimationFrame(this.vadRaf);
    if (this.vadTimer) {
      clearTimeout(this.vadTimer);
      this.vadTimer = null;
    }
    this.vadRaf = 0;
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.mediaRecorder = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.audioCtx?.close();
    this.audioCtx = null;
    this.analyser = null;
  }

  private async transcribe(
    config: MoriConfig,
    blob: Blob,
    mime: string,
  ): Promise<string> {
    if (!config.apiKey) throw new Error("API key requerida para escucharte (STT)");

    const ext = mime.includes("mp4") ? "mp4" : mime.includes("wav") ? "wav" : "webm";
    const name = config.assistantName || "Noe";
    const lexicon = buildLexicon(config);
    const vocab = lexiconPromptHint(lexicon);
    // Fast model first for low latency; fall back to heavier ones
    const attempts = ["gpt-4o-mini-transcribe", "whisper-1", "gpt-4o-transcribe"];

    let lastErr = "";
    for (const model of attempts) {
      const form = new FormData();
      form.append("file", blob, `speech.${ext}`);
      form.append("model", model);
      form.append("language", "es");
      form.append("temperature", "0");
      form.append(
        "prompt",
        `Español (puede mezclar inglés técnico). Conversación con ${name}. ${vocab} Transcribe exactamente lo dicho, respetando nombres propios.`,
      );

      const res = await fetch(
        `${config.baseUrl.replace(/\/$/, "")}/audio/transcriptions`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${config.apiKey}` },
          body: form,
        },
      );
      if (res.ok) {
        const json = await res.json();
        return (json.text || "").trim();
      }
      lastErr = `${model} ${res.status}`;
    }
    throw new Error(`STT error: ${lastErr}`);
  }
}

export const voiceEngine = new VoiceEngine();
