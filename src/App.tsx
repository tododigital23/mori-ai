import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { register, unregisterAll } from "@tauri-apps/plugin-global-shortcut";
import { MoriAvatar } from "./avatar/MoriAvatar";
import { streamChat } from "./core/ai/client";
import { loadConfig, saveConfig, updateConfig } from "./core/config/store";
import { runSmartDictation } from "./core/dictation/smartDictation";
import {
  assistantName,
  describeMoveDirection,
  detectMoveDirection,
  parseVoiceCommand,
  stripAssistantName,
} from "./core/commands/voiceCommands";
import { correctWithDictionary } from "./core/voice/intelligence/correct";
import { detectConversationIntent } from "./core/voice/intelligence/intent";
import { answerFastFact, gatherLiveContext } from "./core/info/liveContext";
import { getLiveLocation, warmLocation } from "./core/info/location";
import {
  buildMemoryContext,
  extractAndStoreMemories,
  forgetMemory,
  loadRecentMessages,
  saveMessage,
} from "./core/memory/db";
import { notify } from "./core/notifications";
import { pluginHost, registerDefaultPlugins } from "./core/plugins/host";
import type { AvatarState, ChatMessage, MoriConfig } from "./core/types";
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
  kind: "open" | "proceed" | "desktop";
  open?: { target: string; label: string };
  desktop?: { action: string; label: string };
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
  const messagesRef = useRef<ChatMessage[]>([]);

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

      // Ensure local voice file is imported (Noelia mp3) — no voice API needed
      try {
        let voicePath = await invoke<string>("get_local_voice_path");
        if (!voicePath) {
          voicePath = await invoke<string>("import_voice_file", {
            sourcePath: DEFAULT_VOICE_SOURCE,
          });
        }
        cfg = {
          ...cfg,
          localVoicePath: voicePath || cfg.localVoicePath,
          // Natural default: OpenAI if key exists (can switch to Local in Ajustes)
          ttsProvider: cfg.ttsProvider || (cfg.apiKey ? "openai" : "local"),
          localTtsVoice: cfg.localTtsVoice || "es-ES-XimenaNeural",
          overlayMode: "floating",
          autoListen: true,
          speakReplies: true,
          assistantName: cfg.assistantName || "Mori",
          useLiveLocation: cfg.useLiveLocation !== false,
        };
        await saveConfig(cfg);
      } catch (err) {
        console.warn("voice import", err);
      }

      setConfig(cfg);
      configRef.current = cfg;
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

      if (cfg.onboardingComplete) {
        // Mic FIRST (main webview must be alive), then park window + show tiny overlay
        setAvatarState("listening");
        if (cfg.autoListen) {
          try {
            await voiceEngine.startAlwaysOn(cfg);
          } catch (err) {
            notify("Micrófono", (err as Error).message, "error");
          }
        }
        try {
          await invoke("set_overlay_mode", { mode: "floating" });
          await invoke("hide_main_window"); // parks off-screen — keeps mic alive
          voiceEngine.resumeListening();
        } catch (err) {
          console.warn("overlay boot", err);
        }
        const n = assistantName(cfg);
        const hello = cfg.userName
          ? `Hola ${cfg.userName}. Soy ${n}. Pregúntame lo que quieras.`
          : `Hola. Soy ${n}. Pregúntame lo que quieras.`;
        if (cfg.speakReplies && cfg.apiKey) {
          void voiceEngine.speak(cfg, hello);
        }
      } else {
        // Need onboarding — show main window
        void invoke("show_main_window");
      }
    })();
    return () => {
      cancelled = true;
      // Do NOT stopAlwaysOn here — Vite HMR was killing the mic permanently
    };
  }, [applyOverlay]);

  // Keep mic alive if it dies (parked window / HMR / macOS suspend)
  useEffect(() => {
    if (!ready || !config.onboardingComplete || !config.autoListen) return;
    const id = window.setInterval(() => {
      if (!voiceEngine.isAlwaysOn()) {
        void voiceEngine.startAlwaysOn(configRef.current).catch(() => undefined);
      } else if (!voiceEngine.isSpeaking()) {
        voiceEngine.resumeListening();
      }
    }, 5000);
    return () => clearInterval(id);
  }, [ready, config.onboardingComplete, config.autoListen]);

  useEffect(() => {
    void emit("mori://avatar-state", avatarState);
  }, [avatarState]);

  useEffect(() => {
    void emit("mori://mouth", mouth);
  }, [mouth]);

  useEffect(() => {
    void emit("mori://name", assistantName(config));
  }, [config.assistantName]);

  const handleUserTextRef = useRef<(text: string) => Promise<void>>(async () => {});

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

  function toggleAssistantActive(force?: boolean) {
    const next = force ?? !activeRef.current;
    setAssistantActive(next);
    activeRef.current = next;
    const n = assistantName(configRef.current);
    const cfg = configRef.current;
    if (next) {
      notify(n, "Activa. Te escucho.", "success");
      setListening(true);
      setAvatarState("listening");
      voiceEngine.forceWakeWordListen(cfg);
      void voiceEngine.speak(cfg, `Hola, soy ${n}. Dime.`);
    } else {
      notify(n, `Desactivada. Di “${n} activate” para volver.`, "info");
      setListening(false);
      setAvatarState("idle");
      voiceEngine.forceWakeWordListen(cfg);
      void voiceEngine.speak(cfg, `Vale, me desactivo. Llámame cuando quieras.`);
    }
  }

  async function persistConfig(next: MoriConfig) {
    setConfig(next);
    await saveConfig(next);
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
      autoListen: true,
      speakReplies: true,
      ttsProvider: voicePath ? "local" : "local",
      overlayMode: "floating",
      localVoicePath: voicePath,
      assistantName: patch.assistantName || "Mori",
    });
    setConfig(next);
    configRef.current = next;
    setAvatarState("listening");
    const n = assistantName(next);
    notify(n, `${next.userName}, ya te escucho.`, "success");
    await voiceEngine.startAlwaysOn(next);
    await applyOverlay("floating");
    await invoke("hide_main_window"); // park off-screen — mic stays alive
    voiceEngine.resumeListening();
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
    void action().catch((err) => {
      notify(assistantName(configRef.current), (err as Error).message, "error");
    });
  }

  async function handleUserText(text: string) {
    if (!text.trim()) {
      voiceEngine.resumeListening();
      return;
    }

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
      voiceEngine.resumeListening();
      return;
    }

    let intent = detectConversationIntent(trimmed);
    let cmd = parseVoiceCommand(trimmed, cfg);
    const isInstantCmd = cmd.type !== "none";

    // Heavy understandVoice ONLY for free chat (saves hundreds of ms on commands)
    let addressed = true;
    let clarify = false;
    let clarifyQuestion: string | null = null;
    if (!isInstantCmd && !pendingConfirmRef.current && !holdRef.current) {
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
      intent = understanding.intent;
      addressed = understanding.addressed;
      clarify = understanding.clarify;
      clarifyQuestion = understanding.clarifyQuestion;
      cmd = parseVoiceCommand(trimmed, cfg);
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
        trimmed = pending.text;
        cmd = parseVoiceCommand(trimmed, cfg);
      } else if (intent === "confirm_no" || intent === "cancel") {
        pendingConfirmRef.current = null;
        await pushAssistantReply("Vale, no hago nada.", trimmed);
        return;
      } else {
        pendingConfirmRef.current = null;
      }
    }

    if (holdRef.current) {
      if (intent === "continue") {
        holdRef.current = false;
        await pushAssistantReply("Sigo.", trimmed);
        return;
      }
      if (intent === "cancel") {
        holdRef.current = false;
        abortRef.current?.abort();
        voiceEngine.stopSpeaking();
        await pushAssistantReply("Cancelado.", trimmed);
        return;
      }
      voiceEngine.resumeListening();
      return;
    }

    if (intent === "hold" && activeRef.current) {
      holdRef.current = true;
      abortRef.current?.abort();
      voiceEngine.stopSpeaking();
      await pushAssistantReply("Vale, espero.", trimmed);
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
      await pushAssistantReply("Dime.", trimmed);
      return;
    }

    // Wake / sleep always work (even when "desactivada")
    if (cmd.type === "activate") {
      if (activeRef.current) {
        voiceEngine.forceWakeWordListen(cfg);
        return;
      }
      setAssistantActive(true);
      activeRef.current = true;
      setListening(true);
      setAvatarState("listening");
      void emit("mori://avatar-state", "listening");
      voiceEngine.forceWakeWordListen(cfg); // mic ON immediately
      notify(assistantName(cfg), "Activa. Te escucho.", "success");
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
      setAssistantActive(false);
      activeRef.current = false;
      setListening(false);
      setAvatarState("idle");
      void emit("mori://avatar-state", "idle");
      voiceEngine.forceWakeWordListen(cfg); // keep wake-word mic alive NOW
      notify(assistantName(cfg), "Desactivada. Di activate para volver.", "info");
      void pushAssistantReply(
        `Me desactivo. Di “${assistantName(cfg)} activate” cuando me necesites.`,
        trimmed,
      );
      return;
    }

    // While deactivated: ignore chat — but allow location/permissions setup
    if (
      !activeRef.current &&
      cmd.type !== "location" &&
      cmd.type !== "desktop" &&
      cmd.type !== "quit" &&
      cmd.type !== "open" &&
      cmd.type !== "web_search"
    ) {
      voiceEngine.resumeListening();
      return;
    }

    // Talking to someone else in the room — don't steal the turn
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
      await pushAssistantReply(`Perfecto. A partir de ahora me llamo ${cmd.name}.`, trimmed);
      return;
    }

    if (cmd.type === "move") {
      voiceEngine.pauseListening();
      speakThen(
        `Me pongo ${describeMoveDirection(cmd.direction)}.`,
        trimmed,
        async () => {
          await invoke("move_overlay", { direction: cmd.direction });
        },
      );
      return;
    }

    if (cmd.type === "settings") {
      voiceEngine.pauseListening();
      speakThen("Abro ajustes.", trimmed, async () => {
        await invoke("show_main_window");
      });
      return;
    }

    if (cmd.type === "web_search") {
      voiceEngine.pauseListening();
      speakThen(`Busco “${cmd.query}” en ${cmd.browser}.`, trimmed, async () => {
        try {
          await invoke("open_url_in_app", { app: cmd.browser, url: cmd.url });
        } catch {
          await invoke("open_external", { target: cmd.url });
        }
      });
      return;
    }

    if (cmd.type === "open") {
      voiceEngine.pauseListening();
      speakThen(`Abro ${cmd.label}.`, trimmed, async () => {
        await invoke("open_external", { target: cmd.target });
      });
      return;
    }

    if (cmd.type === "quit") {
      voiceEngine.pauseListening();
      speakThen(`Cierro ${cmd.label}.`, trimmed, async () => {
        try {
          await invoke("quit_app", { name: cmd.target });
        } catch {
          try {
            await invoke("open_privacy_settings", { pane: "automation" });
          } catch {
            // ignore
          }
          notify(
            assistantName(configRef.current),
            `No pude cerrar ${cmd.label}. Revisa Automatización.`,
            "error",
          );
        }
      });
      return;
    }

    if (cmd.type === "location") {
      voiceEngine.pauseListening();
      if (cmd.action === "enable") {
        const next = await updateConfig({ useLiveLocation: true });
        setConfig(next);
        configRef.current = next;
        const live = await getLiveLocation(true);
        if (!live) {
          try {
            await invoke("open_privacy_settings", { pane: "location" });
          } catch {
            // ignore
          }
          await pushAssistantReply(
            "Activo la ubicación. Si macOS pide permiso, acepta. También en Ajustes → Privacidad → Ubicación.",
            trimmed,
          );
        } else {
          await pushAssistantReply(
            `Ubicación activa. Te sitúo cerca de ${live.label}.`,
            trimmed,
          );
        }
        return;
      }
      if (cmd.action === "disable") {
        const next = await updateConfig({ useLiveLocation: false });
        setConfig(next);
        configRef.current = next;
        await pushAssistantReply("De acuerdo, ya no uso el GPS.", trimmed);
        return;
      }
      if (cmd.action === "permissions") {
        try {
          await invoke("request_accessibility");
          await invoke("open_privacy_settings", { pane: "automation" });
        } catch {
          // ignore
        }
        await pushAssistantReply(
          "Abro los permisos del Mac: Accesibilidad y Automatización. Activa MORI AI en ambas listas.",
          trimmed,
        );
        return;
      }
      // where
      const live = await getLiveLocation(true);
      if (!live) {
        await pushAssistantReply(
          "No tengo ubicación. Di “activa la ubicación” o concédeme permiso en Privacidad del Mac.",
          trimmed,
        );
      } else {
        await pushAssistantReply(`Estás cerca de ${live.label}.`, trimmed);
      }
      return;
    }

    if (cmd.type === "desktop") {
      voiceEngine.pauseListening();
      if (cmd.confirm) {
        pendingConfirmRef.current = {
          text: trimmed,
          kind: "desktop",
          desktop: { action: cmd.action, label: cmd.label },
        };
        void pushAssistantReply(
          `¿Seguro que quieres ${cmd.label}? Di sí o no.`,
          trimmed,
        );
        return;
      }
      speakThen(`${cmd.label}.`, trimmed, async () => {
        const trusted = await invoke<boolean>("check_accessibility");
        if (
          !trusted &&
          ["lock", "spotlight", "copy", "paste", "quit_front", "close_window"].some(
            (a) => cmd.action.includes(a) || a === cmd.action,
          )
        ) {
          await invoke("open_privacy_settings", { pane: "accessibility" });
          throw new Error("Falta Accesibilidad para MORI AI");
        }
        await invoke("desktop_action", { action: cmd.action });
      });
      return;
    }

    trimmed = stripAssistantName(trimmed, cfg);
    if (!trimmed) {
      voiceEngine.resumeListening();
      return;
    }
    voiceEngine.pauseListening();

    // Fast path: weather / time / date / dónde estoy
    const fast = await answerFastFact(
      trimmed,
      cfg.city,
      cfg.useLiveLocation !== false,
    ).catch(() => null);
    if (fast) {
      await pushAssistantReply(fast, trimmed);
      return;
    }

    const forgetMatch = trimmed.match(/^olvida\s+(.+)/i);
    if (forgetMatch?.[1]) {
      try {
        const n = await forgetMemory(forgetMatch[1]);
        const reply: ChatMessage = {
          id: uid(),
          role: "assistant",
          content:
            n > 0
              ? `Hecho. Olvidé ${n} recuerdo(s) relacionados con “${forgetMatch[1]}”.`
              : `No encontré memorias que coincidan con “${forgetMatch[1]}”.`,
          createdAt: new Date().toISOString(),
        };
        setMessages((m) => [...m, {
          id: uid(),
          role: "user",
          content: trimmed,
          createdAt: new Date().toISOString(),
        }, reply]);
        await saveMessage({
          id: uid(),
          role: "user",
          content: trimmed,
          createdAt: new Date().toISOString(),
        });
        await saveMessage(reply);
        setAvatarState("smile");
        if (configRef.current.speakReplies) {
          void voiceEngine.speak(configRef.current, reply.content);
        } else {
          voiceEngine.resumeListening();
        }
        return;
      } catch (err) {
        notify("Memoria", (err as Error).message, "error");
        voiceEngine.resumeListening();
      }
    }

    if (/dicta|modo dictado|escribe en cursor/i.test(trimmed)) {
      await startDictation();
      return;
    }

    const userMsg: ChatMessage = {
      id: uid(),
      role: "user",
      content: trimmed,
      mode: "conversation",
      createdAt: new Date().toISOString(),
    };
    setMessages((m) => [...m, userMsg]);
    setInput("");
    setBusy(true);
    setAvatarState("thinking");
    setStreaming("…");
    void saveMessage(userMsg).catch(() => undefined);

    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    try {
      if (!configRef.current.apiKey) {
        throw new Error("Falta la API key en Ajustes. Doble clic en el avatar para abrirlos.");
      }

      // Skip network weather fetch unless the question needs it
      const liveContext = await gatherLiveContext(
        trimmed,
        configRef.current.city,
        configRef.current.useLiveLocation !== false,
      ).catch(() => "");

      const history = [...messagesRef.current, userMsg].slice(-4);
      const full = await streamChat(
        configRef.current,
        history,
        "",
        {
          signal: abort.signal,
          onToken: (token) => setStreaming(token),
        },
        liveContext,
      );

      if (!full) {
        throw new Error("No recibí respuesta. Intenta de nuevo.");
      }

      const assistantMsg: ChatMessage = {
        id: uid(),
        role: "assistant",
        content: full,
        createdAt: new Date().toISOString(),
      };
      setMessages((m) => [...m, assistantMsg]);
      setStreaming("");
      void saveMessage(assistantMsg).catch(() => undefined);
      void extractAndStoreMemories(configRef.current, trimmed, full).catch(
        () => undefined,
      );

      setAvatarState("smile");
      if (configRef.current.speakReplies) {
        void voiceEngine.speak(configRef.current, full);
      } else {
        voiceEngine.resumeListening();
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setStreaming("");
      setAvatarState("surprise");
      const msg = (err as Error).message || "Error al responder";
      notify(assistantName(configRef.current), msg, "error");
      // Still speak a short error so the user hears feedback
      void voiceEngine.speak(
        configRef.current,
        "No pude responder ahora. Revisa la conexión o la API key.",
      );
    } finally {
      setBusy(false);
    }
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
      </header>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[280px_1fr]">
        <aside className="mori-panel flex flex-col items-center rounded-3xl p-4">
          <MoriAvatar
            state={assistantActive ? avatarState : "idle"}
            mouthOpen={mouth}
            size={220}
          />
          <p className="mt-2 text-center text-xs" style={{ color: "var(--mori-muted)" }}>
            {assistantActive ? "Activa · te escucha" : "DESACTIVADA"}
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
              onSend={() => void handleUserText(input)}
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
