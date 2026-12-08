import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { register, unregisterAll } from "@tauri-apps/plugin-global-shortcut";
import { MoriAvatar } from "./avatar/MoriAvatar";
import {
  runBrainTurn,
  runConfirmedTool,
  type PendingToolConfirm,
} from "./core/ai/brain";
import { syncAiProvider } from "./core/ai/provider";
import { realtimeVoice } from "./core/ai/realtime";
import {
  startCompanionVoice,
  startLocalVoice,
} from "./core/voice/transport";
import { loadConfig, saveConfig, updateConfig } from "./core/config/store";
import { runSmartDictation } from "./core/dictation/smartDictation";
import {
  assistantName,
  describeMoveDirection,
  detectMoveDirection,
  parseVoiceCommand,
  mentionsAssistantName,
  stripAssistantName,
} from "./core/commands/voiceCommands";
import { detectDayCommand, runDayCommand } from "./core/day";
import { correctWithDictionary } from "./core/voice/intelligence/correct";
import { detectConversationIntent } from "./core/voice/intelligence/intent";
import { looksLikeIntentionalSpeech } from "./core/voice/transcriptFilter";
import { getLiveLocation, warmLocation } from "./core/info/location";
import {
  extractAndStoreMemories,
  loadRecentMessages,
  saveMessage,
} from "./core/memory/db";
import { agentLog } from "./core/debugLog";
import { notify } from "./core/notifications";
import { pluginHost, registerDefaultPlugins } from "./core/plugins/host";
import type { AvatarState, ChatMessage, MoriConfig } from "./core/types";
import type { AvatarLookPayload } from "./avatar/MoriAvatar";

function avatarLookFromConfig(cfg: MoriConfig): AvatarLookPayload {
  let style = cfg.avatarStyle || "girl";
  if ((style as string) === "soft") style = "girl";
  return {
    style,
    emoji:
      style === "boy"
        ? "👦"
        : style === "girl"
          ? "👩"
          : cfg.avatarEmoji || "👩",
    imagePath: cfg.avatarImagePath || "",
  };
}
import { DEFAULT_CONFIG, DEFAULT_VOICE_SOURCE } from "./core/types";
import { voiceEngine } from "./core/voice/engine";
import { learnTermsFromUtterance } from "./core/voice/intelligence/learning";
import { understandVoice } from "./core/voice/intelligence/pipeline";
import { ChatPanel } from "./ui/ChatPanel";
import { Onboarding } from "./ui/Onboarding";
import { SettingsPanel } from "./ui/SettingsPanel";
import { StatusBadge } from "./ui/StatusBadge";
import { ToastStack } from "./ui/ToastStack";
import { VoiceControls } from "./ui/VoiceControls";

type Tab = "chat" | "settings" | "plugins";

type PendingConfirm = {
  text: string;
  kind: "open" | "proceed" | "desktop" | "tool";
  open?: { target: string; label: string };
  desktop?: { action: string; label: string };
  tool?: PendingToolConfirm;
};

function uid() {
  return crypto.randomUUID();
}

export default function App() {
  const [config, setConfig] = useState<MoriConfig>(DEFAULT_CONFIG);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("chat");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [avatarState, setAvatarState] = useState<AvatarState>("idle");
  const [mouth, setMouth] = useState(0);
  const [listening, setListening] = useState(false);
  const [assistantActive, setAssistantActive] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const configRef = useRef(config);
  const activeRef = useRef(true);
  const pendingConfirmRef = useRef<PendingConfirm | null>(null);
  const holdRef = useRef(false);
  const busyRef = useRef(false);
  const messagesRef = useRef<ChatMessage[]>([]);
  const handleUserTextRef = useRef<
    (text: string, opts?: { source?: "voice" | "typed" }) => Promise<void>
  >(async () => {});
  const nameMissAtRef = useRef(0);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    activeRef.current = assistantActive;
  }, [assistantActive]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const applyOverlay = useCallback(async (mode = configRef.current.overlayMode) => {
    try {
      await invoke("set_overlay_mode", { mode });
    } catch (err) {
      console.warn("overlay", err);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      registerDefaultPlugins();
      let cfg = await loadConfig();
      if (cancelled) return;

      // Only fill missing voice path — never overwrite user prefs on every launch
      try {
        let voicePath = cfg.localVoicePath || (await invoke<string>("get_local_voice_path"));
        if (!voicePath) {
          voicePath = await invoke<string>("import_voice_file", {
            sourcePath: DEFAULT_VOICE_SOURCE,
          });
        }
        let dirty = false;
        if (voicePath && voicePath !== cfg.localVoicePath) {
          cfg = { ...cfg, localVoicePath: voicePath };
          dirty = true;
        }
        if (!cfg.assistantName) {
          cfg = { ...cfg, assistantName: "Mori" };
          dirty = true;
        }
        if (!cfg.localTtsVoice) {
          cfg = { ...cfg, localTtsVoice: "es-ES-XimenaNeural" };
          dirty = true;
        }
        if (!cfg.ttsProvider) {
          cfg = {
            ...cfg,
            ttsProvider: cfg.apiKey ? "openai" : "local",
          };
          dirty = true;
        }
        if (dirty) await saveConfig(cfg);
      } catch (err) {
        console.warn("voice import", err);
      }

      setConfig(cfg);
      configRef.current = cfg;
      syncAiProvider(cfg);
      if (cfg.useLiveLocation !== false) warmLocation();
      try {
        const history = await loadRecentMessages(50);
        if (!cancelled) setMessages(history);
      } catch {
        // db may init on first tauri run
      }
      try {
        await pluginHost.initAll(cfg);
      } catch {
        // ignore plugin toast noise in early boot
      }

      setReady(true);
      setAssistantActive(true);
      activeRef.current = true;
      void emit("mori://name", assistantName(cfg));
      void emit("mori://avatar-look", avatarLookFromConfig(cfg));

      if (cfg.onboardingComplete) {
        // Park main, then hand voice to overlay (Realtime or classic pipeline)
        setAvatarState("listening");
        try {
          await emit("mori://island-companion");
          await emit("mori://assistant-active", true);
          await invoke("set_overlay_mode", { mode: cfg.overlayMode || "floating" });
          await invoke("hide_main_window");
          if (cfg.autoListen !== false) {
            // Brief delay so overlay listeners are up after park
            await new Promise((r) => window.setTimeout(r, 400));
            const mode = await startCompanionVoice(configRef.current);
            if (mode === "pipeline" && cfg.voiceMode === "realtime") {
              notify(
                assistantName(cfg),
                "Realtime no disponible — uso voz clásica (sí te escucha).",
                "info",
              );
            }
          }
        } catch (err) {
          console.warn("overlay boot", err);
          notify("Micrófono", (err as Error).message, "error");
        }
      } else {
        void invoke("show_main_window");
      }
    })();
    return () => {
      cancelled = true;
      // Do NOT stopAlwaysOn here — Vite HMR was killing the mic permanently
    };
  }, [applyOverlay]);

  // Mic keepalive + handoff overlay ↔ main
  useEffect(() => {
    if (!ready || !config.onboardingComplete) return;

    const revive = () => {
      if (busyRef.current) return;
      // Fully asleep — never reclaim the mic
      if (!activeRef.current || !voiceEngine.isArmed()) return;
      if (voiceEngine.isRemoteHost()) {
        if (!busyRef.current && activeRef.current) {
          void emit("mori://mic-keepalive");
        }
        // Occasional host warm — not every tick
        void invoke("wake_for_work").catch(() => undefined);
        return;
      }
      if (!configRef.current.autoListen) return;
      if (!voiceEngine.isAlwaysOn()) {
        void voiceEngine.startAlwaysOn(configRef.current).catch(() => undefined);
      } else if (!voiceEngine.isSpeaking() && !voiceEngine.isHandling()) {
        voiceEngine.resumeListening();
      }
    };

    const id = window.setInterval(revive, 10000);

    const unsubs = [
      listen<string>("mori://user-transcript", (e) => {
        if (e.payload?.trim()) void handleUserTextRef.current(e.payload);
      }),
      listen<string>("mori://companion-work", (e) => {
        // Overlay already ran open/type/move — mirror into chat history only
        const t = e.payload?.trim();
        if (!t) return;
        void emit("mori://island-status", "listo");
        const userMsg: ChatMessage = {
          id: uid(),
          role: "user",
          content: t,
          createdAt: new Date().toISOString(),
        };
        setMessages((m) => [...m, userMsg]);
        void saveMessage(userMsg).catch(() => undefined);
      }),
      listen<boolean>("mori://listening", (v) => {
        setListening(!!v.payload);
        if (activeRef.current) setAvatarState(v.payload ? "listening" : "idle");
      }),
      listen<boolean>("mori://speaking", (v) => {
        if (v.payload) setAvatarState("speaking");
        else if (activeRef.current) setAvatarState("listening");
      }),
      listen<string>("mori://voice-error", (e) => {
        if (e.payload) notify("Voz", e.payload, "error");
      }),
      listen("mori://overlay-ready", () => {
        // Island booted — always hand mic when companion + autoListen (fixes race
        // where mic-start fired before overlay listeners existed).
        if (!activeRef.current || configRef.current.autoListen === false) return;
        void emit("mori://assistant-active", true);
        void startCompanionVoice(configRef.current).catch((err) =>
          notify("Micrófono", (err as Error).message, "error"),
        );
      }),
      listen<boolean>("mori://assistant-active", (e) => {
        const on = !!e.payload;
        setAssistantActive(on);
        activeRef.current = on;
        setAvatarState(on ? "listening" : "idle");
      }),
      listen("mori://expanded", () => {
        busyRef.current = false;
        void (async () => {
          try {
            await emit("mori://realtime-stop");
            // Make sure main is really up (island click path)
            await invoke("show_main_window").catch(() => undefined);
            setAssistantActive(true);
            activeRef.current = true;
            voiceEngine.arm();
            const mode = await startLocalVoice(configRef.current);
            setAvatarState("listening");
            if (mode === "pipeline") voiceEngine.resumeListening();
            agentLog("main.mic.expanded", mode);
            realtimeVoice.setHandlers({
              onTranscript: (text, role) => {
                if (role === "user") void handleUserTextRef.current(text);
              },
              onSpeakingChange: (v) =>
                setAvatarState(v ? "speaking" : "listening"),
              onError: (err) => notify("Voz Realtime", err.message, "error"),
            });
          } catch (err) {
            agentLog("main.mic.expanded.err", (err as Error).message);
            notify("Micrófono", (err as Error).message, "error");
          }
        })();
      }),
      listen("mori://mic-handed-to-main", () => {
        // Overlay released device; local switch happens on expanded
      }),
      // Red-close of main → park host + hand mic back to island avatar
      listen("mori://main-closed-to-companion", () => {
        void (async () => {
          try {
            const next = {
              ...configRef.current,
              overlayMode: "floating" as const,
            };
            configRef.current = next;
            setConfig(next);
            await saveConfig(next);
            setAssistantActive(true);
            activeRef.current = true;
            await emit("mori://island-companion");
            await emit("mori://assistant-active", true);
            await invoke("hide_main_window");
            await invoke("set_overlay_mode", { mode: "floating" }).catch(
              () => undefined,
            );
            if (next.autoListen !== false) {
              await new Promise((r) => window.setTimeout(r, 250));
              await startCompanionVoice(next);
            }
            agentLog("main.close.companion", "ok");
            notify(assistantName(next), "Modo avatar. Te escucho.", "success");
          } catch (err) {
            agentLog("main.close.companion.err", (err as Error).message);
            notify("Micrófono", (err as Error).message, "error");
          }
        })();
      }),
    ];

    return () => {
      clearInterval(id);
      void Promise.all(unsubs).then((fns) => fns.forEach((u) => u()));
    };
  }, [ready, config.onboardingComplete, config.autoListen]);

  // Auto-guardar ajustes (avatar, nombre, API…) sin depender del botón Guardar
  useEffect(() => {
    if (!ready || !config.onboardingComplete) return;
    const t = window.setTimeout(() => {
      const next = { ...config };
      configRef.current = next;
      syncAiProvider(next);
      void saveConfig(next);
      void emit("mori://avatar-look", avatarLookFromConfig(next));
      void emit("mori://name", assistantName(next));
      void emit("mori://mic-config", next);
    }, 600);
    return () => clearTimeout(t);
  }, [ready, config]);

  useEffect(() => {
    void emit("mori://avatar-state", avatarState);
  }, [avatarState]);

  useEffect(() => {
    void emit("mori://mouth", mouth);
  }, [mouth]);

  useEffect(() => {
    void emit("mori://name", assistantName(config));
  }, [config.assistantName]);

  useEffect(() => {
    void emit("mori://avatar-look", avatarLookFromConfig(config));
  }, [config.avatarStyle, config.avatarEmoji, config.avatarImagePath]);

  useEffect(() => {
    voiceEngine.setListeners({
      onAmplitude: (v) => setMouth(v),
      onListeningChange: (v) => {
        setListening(v);
        // Never show "escuchando" while deactivated (wake-word mic may still run)
        if (!activeRef.current) {
          setAvatarState("idle");
          return;
        }
        setAvatarState(v ? "listening" : "idle");
      },
      onSpeakingChange: (v) => {
        if (!activeRef.current && !v) {
          setAvatarState("idle");
          return;
        }
        setAvatarState(v ? "speaking" : activeRef.current ? "listening" : "idle");
      },
      onTranscript: (text) => {
        void handleUserTextRef.current(text);
      },
      onError: (err) => notify("Voz", err.message, "error"),
    });
  }, []);

  useEffect(() => {
    if (!ready || !config.onboardingComplete) return;

    let alive = true;
    (async () => {
      try {
        await unregisterAll();
        await register(config.dictationHotkey, async (event) => {
          if (event.state !== "Pressed" || !alive) return;
          await startDictation();
        });
        await register(config.pushToTalkHotkey, async (event) => {
          if (!alive || event.state !== "Pressed") return;
          if (!voiceEngine.isAlwaysOn()) {
            await voiceEngine.startAlwaysOn(configRef.current);
            notify(assistantName(configRef.current), "Mic reactivado", "info");
          }
        });
        await register(config.activateHotkey || "CommandOrControl+Shift+A", async (event) => {
          if (!alive || event.state !== "Pressed") return;
          toggleAssistantActive();
        });
      } catch (err) {
        console.warn("shortcuts", err);
      }
    })();

    const unlistenPromise = listen("mori://dictate", () => {
      void startDictation();
    });

    return () => {
      alive = false;
      void unregisterAll();
      void unlistenPromise.then((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    ready,
    config.onboardingComplete,
    config.dictationHotkey,
    config.pushToTalkHotkey,
    config.activateHotkey,
  ]);

  const name = assistantName(config);

  const greeting = useMemo(() => {
    if (!config.userName) return name;
    return `${name} · hola ${config.userName}`;
  }, [config.userName, name]);

  async function wakeAssistant(announce = true) {
    const cfg = configRef.current;
    const n = assistantName(cfg);
    setAssistantActive(true);
    activeRef.current = true;
    voiceEngine.arm();
    void emit("mori://assistant-active", true);
    setListening(true);
    setAvatarState("listening");
    void emit("mori://avatar-state", "listening");
    try {
      if (cfg.overlayMode !== "window") {
        await startCompanionVoice(cfg);
      } else {
        await voiceEngine.startAlwaysOn(cfg);
      }
    } catch {
      voiceEngine.forceWakeWordListen(cfg);
    }
    notify(n, "Activa. Escuchando.", "success");
    if (announce) void voiceEngine.speak(cfg, `Hola, soy ${n}. Dime.`);
  }

  async function sleepAssistant(_announce = false, _spoken = "") {
    const cfg = configRef.current;
    const n = assistantName(cfg);
    setAssistantActive(false);
    activeRef.current = false;
    setListening(false);
    setAvatarState("idle");
    void emit("mori://avatar-state", "idle");
    void emit("mori://assistant-active", false);
    notify(n, "Durmiendo.", "info");
    // Silent on purpose — never coach wake / Activar out loud
    voiceEngine.stopSpeaking();
    voiceEngine.sleepFully();
    void emit("mori://mic-stop");
    void realtimeVoice.stop().catch(() => undefined);
  }

  function toggleAssistantActive(force?: boolean) {
    const next = force ?? !activeRef.current;
    if (next) void wakeAssistant(true);
    else void sleepAssistant(false);
  }

  async function persistConfig(next: MoriConfig) {
    setConfig(next);
    await saveConfig(next);
    void emit("mori://avatar-look", avatarLookFromConfig(next));
  }

  async function minimizeToAvatar() {
    const next = { ...configRef.current, ...config, overlayMode: "floating" as const };
    await persistConfig(next);
    configRef.current = next;
    try {
      await emit("mori://island-companion");
      await emit("mori://assistant-active", true);
      await applyOverlay("floating");
      await invoke("hide_main_window");
      if (next.autoListen !== false) {
        await new Promise((r) => window.setTimeout(r, 300));
        await startCompanionVoice(next);
      }
      notify(assistantName(next), "Modo avatar. Te escucho desde la isla.", "success");
    } catch (err) {
      notify("Overlay", (err as Error).message, "error");
    }
  }

  async function handleOnboarding(patch: Partial<MoriConfig>) {
    let voicePath = "";
    try {
      voicePath = await invoke<string>("import_voice_file", {
        sourcePath: DEFAULT_VOICE_SOURCE,
      });
    } catch {
      // optional
    }
    const next = await updateConfig({
      ...patch,
      onboardingComplete: true,
      autoListen: patch.autoListen ?? true,
      speakReplies: patch.speakReplies ?? true,
      ttsProvider: patch.ttsProvider || (patch.apiKey ? "openai" : "local"),
      overlayMode: "floating",
      localVoicePath: voicePath || patch.localVoicePath,
      assistantName: patch.assistantName || "Mori",
    });
    setConfig(next);
    configRef.current = next;
    setAvatarState("listening");
    const n = assistantName(next);
    notify(n, `${next.userName}, te escucho.`, "success");
    await applyOverlay("floating");
    await invoke("hide_main_window");
    await startCompanionVoice(next);
    setAssistantActive(true);
    void emit("mori://name", n);
    const line = `Hola ${next.userName}. Soy ${n}. Pregúntame lo que quieras.`;
    void voiceEngine.speak(next, line);
  }

  async function pushAssistantReply(content: string, userText: string) {
    const userMsg: ChatMessage = {
      id: uid(),
      role: "user",
      content: userText,
      createdAt: new Date().toISOString(),
    };
    const assistantMsg: ChatMessage = {
      id: uid(),
      role: "assistant",
      content,
      createdAt: new Date().toISOString(),
    };
    setMessages((m) => [...m, userMsg, assistantMsg]);
    void saveMessage(userMsg).catch(() => undefined);
    void saveMessage(assistantMsg).catch(() => undefined);
    if (activeRef.current) setAvatarState("smile");
    // Never await TTS — a slow/hung voice clone was freezing the mic
    if (configRef.current.speakReplies) {
      void voiceEngine.speak(configRef.current, content);
    } else {
      voiceEngine.resumeListening();
    }
  }

  /** Speak immediately, then run the action (no “work then talk” lag). */
  function speakThen(content: string, userText: string, action: () => Promise<void>) {
    void pushAssistantReply(content, userText);
    void emit("mori://island-status", content.slice(0, 42));
    void action()
      .catch((err) => {
        notify(assistantName(configRef.current), (err as Error).message, "error");
        void emit("mori://island-status", "error");
      })
      .finally(() => {
        // Guarantee mic returns even if TTS path glitches
        window.setTimeout(() => {
          if (!voiceEngine.isSpeaking()) voiceEngine.resumeListening();
        }, 800);
      });
  }

  async function handleUserText(
    text: string,
    opts?: { source?: "voice" | "typed" },
  ) {
    try {
      await handleUserTextInner(text, opts);
    } catch (err) {
      agentLog("main.turn.err", (err as Error).message || String(err));
      notify(assistantName(configRef.current), (err as Error).message || "Error", "error");
      voiceEngine.resumeListening();
    }
  }

  async function handleUserTextInner(
    text: string,
    opts?: { source?: "voice" | "typed" },
  ) {
    if (!text.trim()) {
      voiceEngine.resumeListening();
      return;
    }

    const fromVoice = opts?.source !== "typed";

    // Interrupt previous answer instead of ignoring the new question
    if (busy) {
      abortRef.current?.abort();
      voiceEngine.stopSpeaking();
      setBusy(false);
    }

    const cfg = configRef.current;

    // Instant dictionary fix (no network) — enough for move/open/wake
    let trimmed = correctWithDictionary(text, cfg).text.trim();
    if (!trimmed) {
      agentLog("main.drop.empty-after-dict", text.slice(0, 80));
      voiceEngine.resumeListening();
      return;
    }

    // Sleep with mic off — voice wake is impossible; ignore any stray transcripts
    const pending = !!pendingConfirmRef.current;
    const named = mentionsAssistantName(trimmed, cfg);
    if (!activeRef.current && !pending) {
      agentLog("main.sleep.ignore", trimmed.slice(0, 80));
      voiceEngine.sleepFully();
      return;
    }

    // Parse commands on text without the wake name
    const withoutName = stripAssistantName(trimmed, cfg);
    let intent = detectConversationIntent(withoutName);
    // Activate/deactivate patterns need the name still in the string
    let cmd = parseVoiceCommand(trimmed, cfg);
    if (cmd.type === "none" && withoutName !== trimmed) {
      cmd = parseVoiceCommand(withoutName, cfg);
    }

    if (fromVoice) {
      agentLog("main.heard", {
        raw: text.slice(0, 120),
        trimmed: trimmed.slice(0, 120),
        withoutName: withoutName.slice(0, 120),
        named,
        intent,
        cmd,
        active: activeRef.current,
      });
    }

    // Voice noise / Whisper hallucinations → do not start a conversation
    if (
      fromVoice &&
      !pending &&
      cmd.type === "none" &&
      !looksLikeIntentionalSpeech(withoutName || trimmed)
    ) {
      agentLog("main.drop.noise", withoutName.slice(0, 80));
      voiceEngine.resumeListening();
      return;
    }

    // Island shows only real turns
    void emit("mori://island-status", trimmed.slice(0, 42));
    const isInstantCmd = cmd.type !== "none";

    // Heavy understandVoice ONLY for free chat (saves hundreds of ms on commands)
    let addressed = true;
    let clarify = false;
    let clarifyQuestion: string | null = null;
    if (!isInstantCmd && !pending && !holdRef.current) {
      const recentContext = messagesRef.current
        .slice(-3)
        .map((m) => `${m.role}: ${m.content}`)
        .join("\n");
      const understanding = await understandVoice(text, cfg, {
        assistantActive: activeRef.current,
        pendingConfirm: false,
        recentContext,
        useLlmPolish: false,
      });
      trimmed = understanding.text.trim() || trimmed;
      // Activa → no exigir nombre otra vez (modo chatbot)
      if (!activeRef.current && !mentionsAssistantName(trimmed, cfg)) {
        voiceEngine.resumeListening();
        return;
      }
      intent = understanding.intent;
      addressed = activeRef.current ? true : understanding.addressed;
      clarify = understanding.clarify;
      clarifyQuestion = understanding.clarifyQuestion;
      const stripped = stripAssistantName(trimmed, cfg);
      cmd = parseVoiceCommand(trimmed, cfg);
      if (cmd.type === "none") cmd = parseVoiceCommand(stripped, cfg);
      trimmed = stripped || trimmed;
    } else if (cmd.type !== "activate" && cmd.type !== "deactivate") {
      // Keep display/log text with name; execute body without it
      trimmed = withoutName || trimmed;
    }

    // Confirmation gate (low confidence / important actions)
    if (pendingConfirmRef.current) {
      if (intent === "confirm_yes" || intent === "continue") {
        const pending = pendingConfirmRef.current;
        pendingConfirmRef.current = null;
        if (pending.kind === "open" && pending.open) {
          voiceEngine.pauseListening();
          const t = pending.open.target;
          const lab = pending.open.label;
          speakThen(`Abro ${lab}.`, trimmed, async () => {
            await invoke("open_external", { target: t });
          });
          return;
        }
        if (pending.kind === "desktop" && pending.desktop) {
          voiceEngine.pauseListening();
          const act = pending.desktop.action;
          const lab = pending.desktop.label;
          speakThen(`Hecho: ${lab}.`, trimmed, async () => {
            await invoke("desktop_action", { action: act });
          });
          return;
        }
        if (pending.kind === "tool" && pending.tool) {
          voiceEngine.pauseListening();
          setBusy(true);
          setAvatarState("thinking");
          try {
            const result = await runConfirmedTool(
              configRef.current,
              pending.tool,
              messagesRef.current,
              abortRef.current?.signal,
            );
            const am: ChatMessage = {
              id: uid(),
              role: "assistant",
              content: result.text,
              createdAt: new Date().toISOString(),
            };
            setMessages((m) => [...m, am]);
            void saveMessage(am).catch(() => undefined);
            if (configRef.current.speakReplies) {
              void voiceEngine.speak(configRef.current, result.text);
            } else {
              voiceEngine.resumeListening();
            }
          } catch (err) {
            const msg = (err as Error).message || String(err);
            notify(assistantName(cfg), msg, "error");
            voiceEngine.resumeListening();
          } finally {
            setBusy(false);
            if (activeRef.current) setAvatarState("listening");
          }
          return;
        }
        trimmed = pending.text;
        cmd = parseVoiceCommand(trimmed, cfg);
      } else if (intent === "confirm_no" || intent === "cancel") {
        pendingConfirmRef.current = null;
        await pushAssistantReply("Okay, I won't do that.", trimmed);
        return;
      } else {
        pendingConfirmRef.current = null;
      }
    }

    if (holdRef.current) {
      if (intent === "continue") {
        holdRef.current = false;
        await pushAssistantReply("Continuing.", trimmed);
        return;
      }
      if (intent === "cancel") {
        holdRef.current = false;
        abortRef.current?.abort();
        voiceEngine.stopSpeaking();
        await pushAssistantReply("Cancelled.", trimmed);
        return;
      }
      // Real commands OR questions (clima/hora/chat) break out of “espera”
      const { needsLiveInfo } = await import("./core/info/liveContext");
      if (cmd.type !== "none" || needsLiveInfo(trimmed) || trimmed.length > 12) {
        holdRef.current = false;
      } else {
        voiceEngine.resumeListening();
        return;
      }
    }

    if (intent === "hold" && activeRef.current) {
      holdRef.current = true;
      abortRef.current?.abort();
      voiceEngine.stopSpeaking();
      await pushAssistantReply("Okay, holding. Say a command or “continue”.", trimmed);
      // Auto-release hold so she never stays mute forever
      window.setTimeout(() => {
        if (holdRef.current) holdRef.current = false;
      }, 25_000);
      return;
    }

    if (intent === "cancel" && activeRef.current) {
      abortRef.current?.abort();
      voiceEngine.stopSpeaking();
      pendingConfirmRef.current = null;
      await pushAssistantReply("Cancelado.", trimmed);
      return;
    }

    if (intent === "continue" && activeRef.current && cmd.type === "none") {
      await pushAssistantReply("Te escucho.", trimmed);
      return;
    }

    if (cmd.type === "activate") {
      if (activeRef.current) {
        voiceEngine.forceWakeWordListen(cfg);
        return;
      }
      void wakeAssistant(false);
      void pushAssistantReply(`Aquí estoy. Te escucho.`, trimmed);
      return;
    }

    if (cmd.type === "deactivate") {
      const alsoMove = detectMoveDirection(trimmed);
      if (alsoMove && activeRef.current) {
        try {
          await invoke("move_overlay", { direction: alsoMove });
        } catch {
          // ignore
        }
      }
      const userMsg: ChatMessage = {
        id: uid(),
        role: "user",
        content: trimmed,
        createdAt: new Date().toISOString(),
      };
      setMessages((m) => [...m, userMsg]);
      void saveMessage(userMsg).catch(() => undefined);
      // No spoken line — user asked for silence on sleep
      void sleepAssistant(false);
      return;
    }

    // Troko day commands (tasks / focus / habits / tidy / mail draft)
    {
      const dayCmd =
        detectDayCommand(withoutName || trimmed) || detectDayCommand(trimmed);
      if (dayCmd) {
        voiceEngine.pauseListening();
        try {
          const result = await runDayCommand(dayCmd);
          if (result.handled) {
            void pushAssistantReply(result.spoken, trimmed);
            return;
          }
        } catch (err) {
          void pushAssistantReply(
            `No pude: ${(err as Error).message}`.slice(0, 160),
            trimmed,
          );
          return;
        }
      }
    }

    // While deactivated: ignore everything except wake (handled above)
    if (!activeRef.current) {
      voiceEngine.resumeListening();
      return;
    }

    // Name gate already applied; keep for understandVoice ambient edge cases
    if (!addressed && cmd.type === "none") {
      voiceEngine.resumeListening();
      return;
    }

    // Low confidence on important actions → ask, never execute blindly
    if (
      clarify &&
      clarifyQuestion &&
      (cmd.type === "open" ||
        /borra|elimina|olvida|envia|paga|desinstala/i.test(trimmed))
    ) {
      agentLog("main.clarify.block", {
        cmd,
        question: clarifyQuestion.slice(0, 120),
      });
      pendingConfirmRef.current =
        cmd.type === "open"
          ? {
              text: trimmed,
              kind: "open",
              open: { target: cmd.target, label: cmd.label },
            }
          : { text: trimmed, kind: "proceed" };
      await pushAssistantReply(clarifyQuestion, trimmed);
      return;
    }

    // Continuous learning of project/client terms
    void learnTermsFromUtterance(trimmed, cfg)
      .then((next) => {
        if (!next) return;
        setConfig(next);
        configRef.current = next;
      })
      .catch(() => undefined);

    if (cmd.type === "rename") {
      voiceEngine.pauseListening();
      const next = await updateConfig({ assistantName: cmd.name });
      setConfig(next);
      configRef.current = next;
      void emit("mori://name", cmd.name);
      await pushAssistantReply(`Vale. A partir de ahora llámame ${cmd.name}.`, trimmed);
      return;
    }

    if (cmd.type === "move") {
      voiceEngine.pauseListening();
      speakThen(
        `Me muevo ${describeMoveDirection(cmd.direction)}.`,
        trimmed,
        async () => {
          await invoke("move_overlay", { direction: cmd.direction });
        },
      );
      return;
    }

    if (cmd.type === "settings") {
      voiceEngine.pauseListening();
      speakThen("Abro el panel completo.", trimmed, async () => {
        await invoke("show_main_window");
        await startLocalVoice(configRef.current);
      });
      return;
    }

    // ── Live facts (weather / time / date / where) — no GPT ──
    if (cmd.type === "none") {
      try {
        const { answerFastFact } = await import("./core/info/liveContext");
        const fact = await answerFastFact(
          trimmed,
          cfg.city || "Guadalajara, Spain",
          cfg.useLiveLocation !== false,
          "es",
        );
        if (fact) {
          voiceEngine.pauseListening();
          await pushAssistantReply(fact, trimmed);
          return;
        }
      } catch {
        // fall through to brain
      }
    }

    // ── Agent fast-path (no GPT): open / type / paste / reminders ──
    // Opening apps does NOT need Accesibilidad. Typing/paste does.
    // Invoke FIRST (log in Rust too) — never wait on TTS before open/quit.
    if (cmd.type === "open") {
      voiceEngine.pauseListening();
      agentLog("main.open.start", { target: cmd.target, label: cmd.label });
      try {
        await invoke("open_external", { target: cmd.target });
        agentLog("main.open.ok", cmd.target);
        void pushAssistantReply(`Abro ${cmd.label}.`, trimmed);
        void emit("mori://island-status", `Abro ${cmd.label}`.slice(0, 42));
      } catch (err) {
        agentLog("main.open.err", (err as Error).message);
        notify(assistantName(cfg), (err as Error).message, "error");
        void pushAssistantReply(`No pude abrir ${cmd.label}.`, trimmed);
      } finally {
        window.setTimeout(() => {
          if (!voiceEngine.isSpeaking()) voiceEngine.resumeListening();
        }, 800);
      }
      return;
    }

    if (cmd.type === "web_search") {
      voiceEngine.pauseListening();
      agentLog("main.search.start", { query: cmd.query, browser: cmd.browser });
      try {
        try {
          await invoke("open_url_in_app", { app: cmd.browser, url: cmd.url });
        } catch {
          await invoke("open_external", { target: cmd.url });
        }
        agentLog("main.search.ok", cmd.query);
        void pushAssistantReply(
          `Busco “${cmd.query}” en ${cmd.browser}.`,
          trimmed,
        );
      } catch (err) {
        agentLog("main.search.err", (err as Error).message);
        notify(assistantName(cfg), (err as Error).message, "error");
      } finally {
        window.setTimeout(() => {
          if (!voiceEngine.isSpeaking()) voiceEngine.resumeListening();
        }, 800);
      }
      return;
    }

    if (cmd.type === "quit") {
      voiceEngine.pauseListening();
      agentLog("main.quit.start", { target: cmd.target, label: cmd.label });
      try {
        const result = await invoke<string>("quit_app", { name: cmd.target });
        agentLog("main.quit.ok", result || cmd.target);
        void pushAssistantReply(
          result?.trim() || `Cierro ${cmd.label}.`,
          trimmed,
        );
        void emit("mori://island-status", `Cierro ${cmd.label}`.slice(0, 42));
      } catch (err) {
        const msg = (err as Error).message || String(err);
        agentLog("main.quit.err", msg);
        notify(assistantName(cfg), msg, "error");
        // Never pretend success — old path said “Cierro…” even when kill failed
        void pushAssistantReply(
          `No pude cerrar ${cmd.label}. ${msg}`.slice(0, 180),
          trimmed,
        );
      } finally {
        window.setTimeout(() => {
          if (!voiceEngine.isSpeaking()) voiceEngine.resumeListening();
        }, 800);
      }
      return;
    }

    if (cmd.type === "create_reminder") {
      const title = cmd.title.trim();
      if (!title) {
        await pushAssistantReply(
          "¿Qué añado a Recordatorios? Ejemplo: crea un recordatorio comprar leche.",
          trimmed,
        );
        return;
      }
      voiceEngine.pauseListening();
      speakThen(`Recordatorio: ${title}.`, trimmed, async () => {
        await invoke("create_reminder", { title });
      });
      return;
    }

    if (cmd.type === "type_in_app") {
      const { resolveTextToType } = await import("./core/commands/typeIntoApp");
      const payload = resolveTextToType(cmd.text);
      if (!payload.trim()) {
        await pushAssistantReply(
          `¿Qué escribo en ${cmd.label}? Ejemplo: “noe escribe hola en telegram”.`,
          trimmed,
        );
        return;
      }
      voiceEngine.pauseListening();
      speakThen(`Escribo: ${payload}`, trimmed, async () => {
        try {
          await invoke("open_external", { target: cmd.target });
        } catch {
          // ignore
        }
        await invoke("type_in_app", {
          app: cmd.target,
          text: payload,
          newDocument: cmd.newDocument,
          pressEnter: cmd.pressEnter,
        });
      });
      return;
    }

    if (cmd.type === "desktop") {
      if (cmd.confirm) {
        pendingConfirmRef.current = {
          text: trimmed,
          kind: "desktop",
          desktop: { action: cmd.action, label: cmd.label },
        };
        await pushAssistantReply(
          `¿Seguro que quieres ${cmd.label}? Di sí o no.`,
          trimmed,
        );
        return;
      }
      voiceEngine.pauseListening();
      if (/update|brew|actualiz/i.test(cmd.action)) {
        void (async () => {
          try {
            const result = await invoke<string>("desktop_action", {
              action: cmd.action,
            });
            await pushAssistantReply(result || `${cmd.label}.`, trimmed);
          } catch (err) {
            await pushAssistantReply(
              `No pude actualizar: ${(err as Error).message}`.slice(0, 160),
              trimmed,
            );
          }
        })();
        return;
      }
      speakThen(`${cmd.label}.`, trimmed, async () => {
        await invoke("desktop_action", { action: cmd.action });
      });
      return;
    }

    if (cmd.type === "screen_copy") {
      voiceEngine.pauseListening();
      setBusy(true);
      setAvatarState("thinking");
      const sc = cmd.cmd;
      void (async () => {
        try {
          const { resolveScreenText } = await import("./core/commands/readScreenText");
          const { executeTool } = await import("./core/agent/runner");
          const text = await resolveScreenText(cfg, sc);
          await executeTool("clipboard_set", { text });
          if (sc.destination.kind === "speak") {
            await pushAssistantReply(
              text.length > 1200 ? `${text.slice(0, 1200)}…` : text,
              trimmed,
            );
            return;
          }
          if (sc.destination.kind === "clipboard") {
            await pushAssistantReply("Listo — está en el portapapeles.", trimmed);
            return;
          }
          const typed = await executeTool("type_in_app", {
            app: sc.destination.app,
            text,
            newDocument: sc.destination.newDocument,
            pressEnter: sc.destination.pressEnter,
          });
          if (typed.isError) throw new Error(typed.content);
          await pushAssistantReply(
            `Listo: pegado en ${sc.destination.label}${sc.destination.pressEnter ? "" : " (sin enviar)"}.`,
            trimmed,
          );
        } catch (err) {
          const msg = (err as Error).message || String(err);
          notify(assistantName(cfg), msg, "error");
          await pushAssistantReply(`No pude hacerlo: ${msg}`, trimmed);
        } finally {
          setBusy(false);
          if (activeRef.current) setAvatarState("listening");
        }
      })();
      return;
    }

    // ── Brain + Agent tools loop (free chat / vague work) ──
    if (!activeRef.current) {
      voiceEngine.resumeListening();
      return;
    }

    voiceEngine.pauseListening();
    setBusy(true);
    setAvatarState("thinking");
    setInput("");
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    const userMsgBrain: ChatMessage = {
      id: uid(),
      role: "user",
      content: trimmed,
      mode: "conversation",
      createdAt: new Date().toISOString(),
    };
    setMessages((m) => [...m, userMsgBrain]);
    void saveMessage(userMsgBrain).catch(() => undefined);

    try {
      if (configRef.current.voiceBackend === "local") {
        // Ollama / Xiaozhi local — no OpenAI key required
      } else if (configRef.current.allowCloudChat !== true) {
        throw new Error(
          "Chat en la nube desactivado. Usa Voz local (Ollama) o actívalo en Ajustes → Privacidad.",
        );
      } else if (!configRef.current.apiKey) {
        throw new Error(
          "Falta la API key en Ajustes. Haz doble clic en el avatar para abrirlos.",
        );
      }
      void emit("mori://island-status", "pensando…");
      const brain = await runBrainTurn(
        configRef.current,
        trimmed,
        messagesRef.current,
        { signal: abort.signal },
      );

      if (brain.pendingConfirm) {
        pendingConfirmRef.current = {
          text: trimmed,
          kind: "tool",
          tool: brain.pendingConfirm,
        };
      }

      void emit(
        "mori://island-status",
        brain.toolSummaries.length
          ? brain.toolSummaries[0].slice(0, 42)
          : brain.text.slice(0, 42),
      );

      const assistantMsg: ChatMessage = {
        id: uid(),
        role: "assistant",
        content: brain.text,
        createdAt: new Date().toISOString(),
      };
      setMessages((m) => [...m, assistantMsg]);
      void saveMessage(assistantMsg).catch(() => undefined);
      void extractAndStoreMemories(
        configRef.current,
        trimmed,
        brain.text,
      ).catch(() => undefined);

      setAvatarState("smile");
      if (configRef.current.speakReplies) {
        void voiceEngine.speak(configRef.current, brain.text);
      } else {
        voiceEngine.resumeListening();
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        voiceEngine.resumeListening();
        return;
      }
      const msg = (err as Error).message || "Error al responder";
      notify(assistantName(configRef.current), msg, "error");
      void voiceEngine.speak(
        configRef.current,
        "No pude terminar. Revisa la API key o los permisos.",
      );
    } finally {
      setBusy(false);
      if (activeRef.current) setAvatarState("listening");
    }
    return;

  }

  handleUserTextRef.current = handleUserText;

  async function startDictation() {
    voiceEngine.pauseListening();
    setAvatarState("listening");
    notify("Dictado", "Escuchando… enfoca Cursor y habla.", "info");
    try {
      await runSmartDictation(configRef.current, {
        onAmplitude: setMouth,
        onState: (s) => {
          if (s === "listening") setAvatarState("listening");
          if (s === "thinking") setAvatarState("thinking");
          if (s === "typing") setAvatarState("speaking");
          if (s === "done") {
            setAvatarState("smile");
            notify("Dictado", "Prompt escrito en la app enfocada.", "success");
            void pluginHost.emit("dictation:done");
          }
        },
        onError: (err) => notify("Dictado", err.message, "error"),
      });
    } catch (err) {
      setAvatarState("idle");
      notify("Dictado", (err as Error).message, "error");
    } finally {
      if (configRef.current.autoListen) voiceEngine.resumeListening();
    }
  }

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center">
        <div style={{ fontFamily: "var(--mori-font-display)", color: "var(--mori-cyan)" }}>
          {assistantName(config)} iniciando…
        </div>
      </div>
    );
  }

  if (!config.onboardingComplete) {
    return (
      <>
        <ToastStack />
        <Onboarding config={config} onComplete={handleOnboarding} />
      </>
    );
  }

  return (
    <div className="flex h-full flex-col p-4 md:p-5">
      <ToastStack />
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div
            className="text-xs tracking-[0.28em]"
            style={{ color: "var(--mori-cyan)", fontFamily: "var(--mori-font-display)" }}
          >
            {name.toUpperCase()} AI
          </div>
          <h1 className="text-xl md:text-2xl" style={{ fontFamily: "var(--mori-font-display)" }}>
            {greeting}
          </h1>
        </div>
        <StatusBadge
          state={assistantActive ? avatarState : "idle"}
          name={name}
          active={assistantActive}
        />
        <button
          type="button"
          className="mori-btn mori-btn-primary text-sm"
          onClick={() => void minimizeToAvatar()}
        >
          Solo avatar
        </button>
      </header>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[280px_1fr]">
        <aside className="mori-panel flex flex-col items-center rounded-3xl p-4">
          <MoriAvatar
            state={assistantActive ? avatarState : "idle"}
            mouthOpen={mouth}
            size={220}
            style={config.avatarStyle || "girl"}
            emoji={
              config.avatarStyle === "boy"
                ? "👦"
                : config.avatarStyle === "girl"
                  ? "👩"
                  : config.avatarEmoji || "👩"
            }
            imagePath={config.avatarImagePath || ""}
          />
          <p className="mt-2 text-center text-xs" style={{ color: "var(--mori-muted)" }}>
            {assistantActive ? "Active · listening" : "SLEEPING"}
          </p>
          <div className="mt-4 w-full">
            <VoiceControls
              listening={listening}
              active={assistantActive}
              assistantName={name}
              autoListen={config.autoListen}
              localVoicePath={config.localVoicePath}
              ttsProvider={config.ttsProvider}
              onDictate={() => void startDictation()}
              onToggleActive={() => toggleAssistantActive()}
              onToggleAuto={() => {
                const next = !config.autoListen;
                const updated = { ...config, autoListen: next };
                void persistConfig(updated);
                if (next) void voiceEngine.startAlwaysOn(updated);
                else voiceEngine.stopAlwaysOn();
              }}
            />
          </div>
          <div className="mt-4 flex w-full gap-2">
            {(["chat", "settings", "plugins"] as Tab[]).map((t) => (
              <button
                key={t}
                type="button"
                className="mori-btn flex-1 text-xs capitalize"
                style={{
                  borderColor:
                    tab === t ? "rgba(79,209,255,0.65)" : "var(--mori-border)",
                }}
                onClick={() => setTab(t)}
              >
                {t === "chat" ? "Chat" : t === "settings" ? "Ajustes" : "Plugins"}
              </button>
            ))}
          </div>
        </aside>

        <main className="mori-panel min-h-0 rounded-3xl p-4 md:p-5">
          {tab === "chat" && (
            <ChatPanel
              messages={messages}
              streaming={streaming}
              input={input}
              onInput={setInput}
              onSend={() => void handleUserText(input, { source: "typed" })}
              disabled={busy}
            />
          )}
          {tab === "settings" && (
            <SettingsPanel
              config={config}
              onChange={(patch) => setConfig((c) => ({ ...c, ...patch }))}
              onNotify={(title, body, level) => notify(title, body, level || "info")}
              onSave={() => {
                void persistConfig(config).then(() => {
                  if (config.autoListen) void voiceEngine.startAlwaysOn(config);
                  else voiceEngine.stopAlwaysOn();
                });
                notify("Ajustes", "Configuración guardada.", "success");
              }}
              onApplyOverlay={() => {
                void persistConfig(config).then(() => applyOverlay(config.overlayMode));
                notify("Overlay", `Modo ${config.overlayMode}`, "info");
              }}
              onMinimizeToAvatar={() => void minimizeToAvatar()}
            />
          )}
          {tab === "plugins" && (
            <div className="space-y-3">
              <p className="text-sm" style={{ color: "var(--mori-muted)" }}>
                Sistema modular de plugins. Cursor activo; el resto son stubs para Fase 2.
              </p>
              {pluginHost.list().map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl px-4 py-3"
                  style={{ border: "1px solid var(--mori-border)" }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div style={{ fontFamily: "var(--mori-font-display)" }}>{p.name}</div>
                      <div className="text-xs" style={{ color: "var(--mori-muted)" }}>
                        {p.description}
                      </div>
                    </div>
                    <span
                      className="text-[10px] uppercase tracking-wider"
                      style={{
                        color: p.enabled === false ? "var(--mori-muted)" : "var(--mori-teal)",
                      }}
                    >
                      {p.enabled === false ? "stub" : "activo"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
