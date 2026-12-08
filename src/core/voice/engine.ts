import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MoriConfig } from "../types";
import { synthesizeElevenLabs, toSpokenText } from "./customVoice";
import { buildLexicon } from "./intelligence/correct";
import { lexiconPromptHint } from "./intelligence/dictionary";
import { realtimeVoice } from "../ai/realtime";
import {
  remoteConfigSync,
  remoteMicForceWake,
  remoteMicPause,
  remoteMicResume,
  remoteMicStart,
  remoteMicStop,
  remoteMicUnstick,
  remoteSpeak,
  remoteSpeakStop,
} from "./remoteHost";
import { NativeSpeechSession } from "./nativeSpeech";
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
  /** Rolling audio while always-on (preroll so we don't clip the first word). */
  private ringChunks: BlobPart[] = [];
  /** Chunks for the current utterance (includes preroll). */
  private utterChunks: BlobPart[] = [];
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
  /** True from transcript delivery until resumeListening — blocks eager unmute. */
  private handling = false;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private peakRms = 0;
  private utteranceStartedAt = 0;
  private cooldownUntil = 0;
  /** When mic was muted — used to unstick if UI/TTS never resumes. */
  private ignoreSince = 0;
  private unstickTimer: ReturnType<typeof setTimeout> | null = null;
  /** Smoothed ambient noise — VAD adapts above room floor, not to every hush. */
  private noiseFloor = 0.008;
  private readonly RING_SLICES = 6; // ~600ms preroll at 100ms/slice
  private readonly SLICE_MS = 100;
  /** Keep appending recorder slices briefly after VAD ends (last syllable). */
  private captureUntil = 0;
  /**
   * Avatar/icon mode: mic+TTS run in the overlay webview (always visible).
   * Main parks invisible and only handles commands — otherwise macOS suspends the mic.
   */
  private remoteHost = false;
  /**
   * When false, assistant is fully asleep: no mic, no wake-word, no keepalive reclaim.
   * User must press Activar / hotkey / voice only while already armed.
   */
  private armed = true;
  /** macOS / WebKit dictation when voiceBackend === "local" */
  private nativeSpeech: NativeSpeechSession | null = null;
  private nativeFinalCooldown = 0;

  setListeners(listeners: VoiceListener) {
    this.listeners = { ...this.listeners, ...listeners };
  }

  usesNativeSpeech(_config?: MoriConfig | null) {
    // WebKit dictation is flaky in Tauri WKWebView (silent fails / no reply).
    // Always use MediaRecorder VAD so voice responds reliably.
    return false;
  }

  isArmed() {
    return this.armed;
  }

  /** Full sleep — releases the mic (orange menu-bar indicator goes away). */
  sleepFully() {
    this.armed = false;
    this.handling = false;
    this.ignoreInput = true;
    this.stopSpeaking();
    this.stopAlwaysOn();
    this.clearRemoteHost();
  }

  /** Allow mic again (call before startAlwaysOn / companion voice). */
  arm() {
    this.armed = true;
    this.ignoreInput = false;
  }

  isSpeaking() {
    return this.speaking;
  }

  isAlwaysOn() {
    return this.alwaysOn;
  }

  isRemoteHost() {
    return this.remoteHost;
  }

  isHandling() {
    return this.handling;
  }

  /**
   * Mark main as companion host without starting classic mic
   * (used when overlay runs OpenAI Realtime).
   */
  markRemoteHost(config: MoriConfig) {
    this.config = config;
    this.remoteHost = true;
    this.alwaysOn = true;
    this.ignoreInput = false;
    this.processing = false;
    this.speaking = false;
    this.stopUtterance(false);
    this.stopWatchdog();
    this.cleanupStream();
    this.listeners.onListeningChange?.(true);
  }

  clearRemoteHost() {
    this.remoteHost = false;
  }

  /** Hand mic to the floating overlay (modo solo icono / pipeline). */
  async switchToRemoteHost(config: MoriConfig) {
    if (!this.armed) return;
    const already = this.remoteHost && this.alwaysOn;
    this.config = config;
    this.remoteHost = true;
    this.alwaysOn = true;
    this.ignoreInput = false;
    this.processing = false;
    if (config.voiceMode === "realtime") {
      this.markRemoteHost(config);
      await remoteConfigSync(config);
      return;
    }
    if (already) {
      // Sync config only — never force-resume (interrupts island think/speak)
      await remoteConfigSync(config);
      return;
    }
    this.speaking = false;
    this.stopUtterance(false);
    this.stopWatchdog();
    this.cleanupStream();
    await remoteMicStart(config);
    this.listeners.onListeningChange?.(true);
  }

  /** Bring mic back to main (modo extendido). */
  async switchToLocalHost(config: MoriConfig) {
    await remoteMicStop();
    this.remoteHost = false;
    await this.startAlwaysOn(config);
  }

  async startAlwaysOn(config: MoriConfig) {
    if (!this.armed) return;
    this.config = config;
    this.alwaysOn = true;
    this.ignoreInput = false;
    this.processing = false;
    this.cooldownUntil = 0;
    if (this.remoteHost) {
      await remoteMicStart(config);
      this.listeners.onListeningChange?.(true);
      return;
    }
    // Local Xiaozhi-style: system dictation inside MORI (no cloud Whisper)
    if (this.usesNativeSpeech(config)) {
      this.startNativeSpeech(config);
      this.listeners.onListeningChange?.(true);
      return;
    }
    // Keep existing stream if healthy — reopening mid-speech killed transcription
    if (!this.stream || !this.analyser) {
      await this.ensureMic();
    } else {
      await this.ensureMic();
    }
    this.startWatchdog();
    this.listeners.onListeningChange?.(true);
  }

  private startNativeSpeech(config: MoriConfig) {
    this.stopNativeSpeech();
    const lang = config.replyLanguage === "en" ? "en-US" : "es-ES";
    this.nativeSpeech = new NativeSpeechSession(lang, {
      onTranscript: (text, isFinal) => {
        if (!this.alwaysOn || this.ignoreInput || this.speaking || !this.armed) {
          return;
        }
        if (performance.now() < this.cooldownUntil) return;
        if (!isFinal) {
          this.listeners.onAmplitude?.(0.35);
          return;
        }
        if (performance.now() < this.nativeFinalCooldown) return;
        const cleaned = cleanTranscript(text);
        if (!cleaned) return;
        this.nativeFinalCooldown = performance.now() + 700;
        this.handling = true;
        this.ignoreInput = true;
        this.ignoreSince = performance.now();
        this.listeners.onTranscript?.(cleaned);
        if (this.unstickTimer) clearTimeout(this.unstickTimer);
        this.unstickTimer = setTimeout(() => {
          if (this.ignoreInput && !this.speaking) this.unstick();
        }, 16_000);
      },
      onListeningChange: (v) => this.listeners.onListeningChange?.(v),
      onError: (err) => this.listeners.onError?.(err),
    });
    this.nativeSpeech.start();
  }

  private stopNativeSpeech() {
    this.nativeSpeech?.stop();
    this.nativeSpeech = null;
  }

  stopAlwaysOn() {
    this.alwaysOn = false;
    this.ignoreInput = false;
    this.stopNativeSpeech();
    if (this.remoteHost) {
      void remoteMicStop();
      this.listeners.onListeningChange?.(false);
      return;
    }
    this.stopUtterance(false);
    this.stopWatchdog();
    this.cleanupStream();
    this.listeners.onListeningChange?.(false);
  }

  pauseListening() {
    if (this.remoteHost) {
      this.ignoreInput = true;
      this.ignoreSince = performance.now();
      void remoteMicPause();
      return;
    }
    this.ignoreInput = true;
    this.ignoreSince = performance.now();
    if (this.nativeSpeech) {
      this.stopNativeSpeech();
      return;
    }
    this.stopUtterance(false);
  }

  resumeListening() {
    if (!this.armed || !this.alwaysOn) return;
    this.handling = false;
    this.ignoreInput = false;
    this.ignoreSince = 0;
    this.processing = false;
    this.silenceMs = 0;
    this.speechMs = 0;
    this.peakRms = 0;
    this.cooldownUntil = 0;
    if (this.unstickTimer) {
      clearTimeout(this.unstickTimer);
      this.unstickTimer = null;
    }
    if (this.remoteHost) {
      void remoteMicResume();
      this.listeners.onListeningChange?.(true);
      return;
    }
    if (this.usesNativeSpeech(this.config)) {
      // Keep existing session — restarting every keepalive caused blink/Dock bounce
      if (!this.nativeSpeech && this.config) this.startNativeSpeech(this.config);
      this.listeners.onListeningChange?.(true);
      return;
    }
    void this.ensureMic()
      .then(() => this.listeners.onListeningChange?.(true))
      .catch((err) => this.listeners.onError?.(err as Error));
  }

  /** Hard recovery when the pipeline freezes mid-command. */
  unstick() {
    if (!this.armed) return;
    this.speaking = false;
    this.processing = false;
    this.handling = false;
    this.ignoreInput = false;
    this.ignoreSince = 0;
    this.currentAudio = null;
    this.cooldownUntil = 0;
    if (this.unstickTimer) {
      clearTimeout(this.unstickTimer);
      this.unstickTimer = null;
    }
    if (this.remoteHost) {
      void remoteMicUnstick();
      return;
    }
    if (this.alwaysOn) this.resumeListening();
  }

  forceWakeWordListen(config?: MoriConfig) {
    if (!this.armed) return;
    if (config) this.config = config;
    this.alwaysOn = true;
    this.handling = false;
    this.ignoreInput = false;
    this.processing = false;
    this.speaking = false;
    this.cooldownUntil = 0;
    this.silenceMs = 0;
    this.speechMs = 0;
    if (this.remoteHost) {
      void remoteMicForceWake(this.config!);
      this.listeners.onListeningChange?.(true);
      return;
    }
    if (this.usesNativeSpeech(this.config)) {
      if (!this.nativeSpeech && this.config) this.startNativeSpeech(this.config);
      this.listeners.onListeningChange?.(true);
      return;
    }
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

    // Only skip local TTS when Realtime is actually connected (not just configured)
    // Extra mute after TTS so her own voice isn't transcribed as a user turn
    const echoGuardMs = Math.min(2800, 900 + spoken.length * 35);

    if (realtimeVoice.isActive()) {
      this.cooldownUntil = performance.now() + echoGuardMs;
      this.resumeListening();
      return;
    }

    if (this.remoteHost) {
      this.speaking = true;
      this.ignoreInput = true;
      this.listeners.onSpeakingChange?.(true);
      try {
        await remoteSpeak(config, spoken);
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          const t = window.setTimeout(finish, 60_000);
          void listen("mori://speak-done", () => {
            window.clearTimeout(t);
            finish();
          }).then((un) => {
            // Unlisten after first event via timeout cleanup path
            window.setTimeout(() => un(), 60_500);
          });
        });
      } catch (err) {
        this.listeners.onError?.(err as Error);
      } finally {
        this.speaking = false;
        this.listeners.onSpeakingChange?.(false);
        this.cooldownUntil = performance.now() + echoGuardMs;
        this.resumeListening();
      }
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
      this.cooldownUntil = performance.now() + echoGuardMs;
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
      this.cooldownUntil = performance.now() + echoGuardMs;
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

    // Simple playback — WebAudio MediaElementSource was hanging (no onended)
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      audio.onended = finish;
      audio.onerror = () => reject(new Error("Audio playback failed"));
      // Cap: never block the mic forever if onended never fires
      const cap = window.setTimeout(finish, 28_000);
      void audio
        .play()
        .then(() => {
          // Prefer duration-based end when metadata available
          const d = audio.duration;
          if (Number.isFinite(d) && d > 0) {
            window.setTimeout(finish, Math.min(28_000, d * 1000 + 400));
          }
        })
        .catch((err) => {
          window.clearTimeout(cap);
          reject(err);
        });
      audio.addEventListener(
        "ended",
        () => {
          window.clearTimeout(cap);
          finish();
        },
        { once: true },
      );
    });
  }

  stopSpeaking() {
    if (this.remoteHost) {
      void remoteSpeakStop();
      this.speaking = false;
      this.listeners.onSpeakingChange?.(false);
      return;
    }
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
      const now = performance.now();
      // Never eager-unmute while a command/TTS is in flight — only hard recover
      if (
        this.ignoreInput &&
        !this.handling &&
        !this.speaking &&
        !this.processing &&
        !this.currentAudio &&
        this.ignoreSince > 0 &&
        now - this.ignoreSince > 2500
      ) {
        this.ignoreInput = false;
        this.ignoreSince = 0;
      }
      // Hard unstick: muted too long (hung TTS or lost command handler)
      if (
        this.ignoreInput &&
        this.ignoreSince > 0 &&
        now - this.ignoreSince > 14_000
      ) {
        this.unstick();
      }
      if (this.speaking && this.currentAudio) {
        const a = this.currentAudio;
        if (a.ended || a.paused) {
          this.stopSpeaking();
          this.resumeListening();
        }
      }
    }, 1000);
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
      this.ensureContinuousRecorder();
      return;
    }

    // AGC on, light noise suppression — clearer speech for Whisper without killing soft voice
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
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.35;
    source.connect(this.analyser);
    this.lastTick = performance.now();
    this.ensureContinuousRecorder();
    this.loopVad();
  }

  /** Always-on recorder with ring buffer — utterance gets ~600ms preroll. */
  private ensureContinuousRecorder() {
    if (!this.stream) return;
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") return;

    try {
      this.mediaRecorder = new MediaRecorder(this.stream, {
        mimeType: this.mime,
        audioBitsPerSecond: 160000,
      });
    } catch {
      try {
        this.mediaRecorder = new MediaRecorder(this.stream, { mimeType: this.mime });
      } catch {
        this.mediaRecorder = new MediaRecorder(this.stream);
      }
    }

    this.ringChunks = [];
    this.utterChunks = [];
    this.mediaRecorder.ondataavailable = (e) => {
      if (!e.data || e.data.size <= 0) return;
      this.ringChunks.push(e.data);
      while (this.ringChunks.length > this.RING_SLICES) this.ringChunks.shift();
      if (this.inUtterance || performance.now() < this.captureUntil) {
        this.utterChunks.push(e.data);
      }
    };
    this.mediaRecorder.onerror = () => {
      this.mediaRecorder = null;
    };
    try {
      this.mediaRecorder.start(this.SLICE_MS);
    } catch {
      this.mediaRecorder = null;
    }
  }

  private loopVad() {
    this.vadTimer = null;
    if (!this.analyser) {
      this.vadRaf = 0;
      return;
    }

    const data = new Uint8Array(this.analyser.fftSize);
    const now = performance.now();
    const dt = Math.min(80, now - this.lastTick);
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
        ? Math.min(1, rms * 8)
        : Math.min(1, rms * 5),
    );

    // Track ambient floor slowly — never chase hush (phantom triggers)
    if (!this.inUtterance && !this.speaking && !this.processing) {
      this.noiseFloor = this.noiseFloor * 0.98 + rms * 0.02;
      this.noiseFloor = Math.min(0.02, Math.max(0.008, this.noiseFloor));
    }
    // Strict start: clear voice only. Soft end so Spanish isn't chopped.
    const SPEECH_ON = Math.min(
      0.045,
      Math.max(0.022, this.noiseFloor * 3.2 + 0.01),
    );
    const SPEECH_OFF = SPEECH_ON * 0.5;
    const START_HOLD_MS = 320; // was 150 — noise bursts were starting utterances
    const SILENCE_END_MS = 900;
    const MIN_SPEECH_MS = 450; // need real speech, not a click
    const MAX_UTTERANCE_MS = 18_000;
    const MIN_PEAK = Math.max(0.024, SPEECH_ON * 0.95);
    const cooling = now < this.cooldownUntil;

    if (
      this.alwaysOn &&
      !this.ignoreInput &&
      !this.speaking &&
      !this.processing &&
      !cooling
    ) {
      const loud = rms >= (this.inUtterance ? SPEECH_OFF : SPEECH_ON);
      if (loud) {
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
        const hadVoice = this.peakRms >= MIN_PEAK;
        if (
          (this.silenceMs >= SILENCE_END_MS &&
            this.speechMs >= MIN_SPEECH_MS &&
            hadVoice) ||
          elapsed >= MAX_UTTERANCE_MS
        ) {
          this.stopUtterance(true);
        }
      } else {
        this.speechMs = Math.max(0, this.speechMs - dt * 1.4);
        this.silenceMs = 0;
      }
    }

    // Do NOT barge-in on mic energy while TTS plays — speaker echo was cutting her off.

    this.vadRaf = 1;
    this.vadTimer = setTimeout(() => this.loopVad(), 25);
  }

  private startUtterance() {
    if (!this.stream || this.inUtterance) return;
    this.ensureContinuousRecorder();
    // Keep ~600ms before the VAD trigger so “Mori / activa / anota” isn't clipped
    this.utterChunks = this.ringChunks.slice(-this.RING_SLICES);
    this.inUtterance = true;
    this.silenceMs = 0;
    this.utteranceStartedAt = performance.now();
    this.listeners.onListeningChange?.(true);
  }

  private stopUtterance(transcribe: boolean) {
    if (!this.inUtterance) {
      this.inUtterance = false;
      return;
    }

    const peak = this.peakRms;
    const speechMs = this.speechMs;
    this.inUtterance = false;
    this.speechMs = 0;
    this.silenceMs = 0;
    // Keep capturing one more slice so the last syllable isn't dropped
    this.captureUntil = performance.now() + this.SLICE_MS + 80;

    const type = this.mediaRecorder?.mimeType || this.mime;
    window.setTimeout(() => {
      void this.finishUtterance(transcribe, peak, speechMs, type);
    }, this.SLICE_MS + 100);
  }

  private async finishUtterance(
    transcribe: boolean,
    peak: number,
    speechMs: number,
    type: string,
  ) {
    const all = this.utterChunks.slice();
    this.utterChunks = [];
    this.captureUntil = 0;
    const blob = new Blob(all, { type });

    const tooSmall = blob.size < 1200;
    const tooQuiet = peak > 0 && peak < 0.02;
    const tooShort = speechMs < 350;
    if (!this.config) {
      this.listeners.onError?.(
        new Error("Mic activo pero sin config/API — reinicia MORI AI"),
      );
      this.ignoreInput = false;
      this.processing = false;
      this.resumeListening();
      return;
    }
    if (!transcribe || tooSmall || tooQuiet || tooShort) {
      this.ignoreInput = false;
      this.processing = false;
      this.resumeListening();
      return;
    }

    this.processing = true;
    this.ignoreInput = true;
    this.ignoreSince = performance.now();
    try {
      const text = await this.transcribe(this.config, blob, type);
      const cleaned = cleanTranscript(text);
      if (cleaned) {
        this.handling = true;
        this.ignoreInput = true;
        this.ignoreSince = performance.now();
          this.cooldownUntil = performance.now() + 600;
        this.listeners.onTranscript?.(cleaned);
        if (this.unstickTimer) clearTimeout(this.unstickTimer);
        this.unstickTimer = setTimeout(() => {
          if (this.ignoreInput && !this.speaking) this.unstick();
        }, 16_000);
      } else {
        this.resumeListening();
      }
    } catch (err) {
      this.listeners.onError?.(err as Error);
      this.resumeListening();
    } finally {
      this.processing = false;
    }
  }

  private cleanupStream() {
    cancelAnimationFrame(this.vadRaf);
    if (this.vadTimer) {
      clearTimeout(this.vadTimer);
      this.vadTimer = null;
    }
    this.vadRaf = 0;
    this.inUtterance = false;
    this.ringChunks = [];
    this.utterChunks = [];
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
    if (config.voiceBackend !== "local" && !config.apiKey) {
      throw new Error("API key requerida para escucharte (STT nube)");
    }

    const { getAiProvider } = await import("../ai/provider");
    const name = config.assistantName || "Mori";
    const lexicon = buildLexicon(config);
    const vocab = lexiconPromptHint(lexicon);
    return getAiProvider().transcribe(config, {
      blob,
      mime,
      language: "es",
      prompt:
        `Transcripción literal en español de España (castellano). Asistente: ${name}. ${vocab} ` +
        `Comandos típicos: activa, desactiva, anota una tarea, enfoque, ordena el escritorio, ` +
        `abre Telegram, escribe en Notas, temporizador, resumen. ` +
        `Si solo hay ruido o silencio, responde vacío. No inventes “gracias”, subtítulos ni inglés.`,
    });
  }
}

export const voiceEngine = new VoiceEngine();
