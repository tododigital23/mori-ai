import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { runCompanionWork } from "../core/agent/companionWork";
import { syncAiProvider } from "../core/ai/provider";
import { realtimeVoice } from "../core/ai/realtime";
import { agentLog } from "../core/debugLog";
import type { AvatarState, MoriConfig } from "../core/types";
import { voiceEngine } from "../core/voice/engine";
import "../styles/theme.css";

function applyOverlayConfig(cfg: MoriConfig) {
  syncAiProvider(cfg);
  return cfg;
}

async function openExtended() {
  try {
    // Stop island mic keepalive path before handing to main
    await emit("mori://island-expanded");
    voiceEngine.stopAlwaysOn();
    await realtimeVoice.stop().catch(() => undefined);
    await emit("mori://mic-handed-to-main");
    await invoke("show_main_window");
    await emit("mori://expanded");
  } catch (err) {
    console.error("show_main_window", err);
    try {
      await invoke("show_main_window");
      await emit("mori://expanded");
    } catch (err2) {
      console.error("show_main_window.retry", err2);
      // Don't leave island expanded with mic dead
      await emit("mori://island-companion");
    }
  }
}

/**
 * Troko-Desk Dynamic Island — only avatar (no “escuchando” text).
 * Eyes follow the system cursor. Overlay owns the mic.
 */
export default function OverlayApp() {
  const [state, setState] = useState<AvatarState>("idle");
  const [amp, setAmp] = useState(0);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const [status, setStatus] = useState("");
  const [flash, setFlash] = useState<{ ok: boolean; word: string } | null>(
    null,
  );
  const [timerLabel, setTimerLabel] = useState("");
  const dragTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cfgRef = useRef<MoriConfig | null>(null);
  const islandRef = useRef<HTMLDivElement | null>(null);
  const workBusyRef = useRef(false);
  const pendingTranscriptRef = useRef<string | null>(null);
  /** When true, do not steal mic back from the extended window. */
  const expandedRef = useRef(false);
  /** Sleep mode: only wake-word; ignore ambient speech. */
  const assistantActiveRef = useRef(true);

  const active =
    state === "listening" ||
    state === "thinking" ||
    state === "speaking" ||
    state === "smile";
  const listening = state === "listening";
  const speaking = state === "speaking";
  const thinking = state === "thinking";

  useEffect(() => {
    const runIslandTurn = async (raw: string) => {
      const t = raw.trim();
      if (!t) {
        voiceEngine.resumeListening();
        return;
      }
      if (workBusyRef.current) {
        pendingTranscriptRef.current = t;
        return;
      }
      workBusyRef.current = true;
      setState("thinking");
      try {
        agentLog("overlay.transcript", t);
        const cfg = cfgRef.current;
        if (cfg) {
          const handled = await runCompanionWork(
            t,
            cfg,
            (line) => {
              setStatus(line.slice(0, 36));
              if (statusClearRef.current) clearTimeout(statusClearRef.current);
              statusClearRef.current = setTimeout(() => setStatus(""), 4500);
            },
            { active: assistantActiveRef.current },
          );
          agentLog("overlay.handled", {
            t,
            handled,
            active: assistantActiveRef.current,
          });
          if (handled === "silent") {
            // Sleeping: swallowed noise — stay idle, keep mic for wake only
            if (!assistantActiveRef.current) setState("idle");
            return;
          }
          if (handled) {
            void emit("mori://companion-work", t);
            return;
          }
        } else {
          agentLog("overlay.no-config", t);
        }
        // While sleeping, never forward ambient speech to main (that auto-woke her)
        if (!assistantActiveRef.current) {
          voiceEngine.resumeListening();
          setState("idle");
          return;
        }
        void emit("mori://user-transcript", t);
        if (!voiceEngine.isSpeaking()) voiceEngine.resumeListening();
      } catch (err) {
        agentLog("overlay.turn.err", (err as Error).message);
        voiceEngine.resumeListening();
      } finally {
        workBusyRef.current = false;
        const next = pendingTranscriptRef.current;
        pendingTranscriptRef.current = null;
        if (next) {
          void runIslandTurn(next);
        } else if (!voiceEngine.isSpeaking() && voiceEngine.isAlwaysOn()) {
          setState(assistantActiveRef.current ? "listening" : "idle");
        }
      }
    };

    voiceEngine.setListeners({
      onAmplitude: (v) => {
        setAmp(v);
        void emit("mori://mouth", v);
      },
      onListeningChange: (v) => {
        setState((s) => {
          if (s === "speaking") return s;
          if (!assistantActiveRef.current) return "idle";
          return v ? "listening" : "idle";
        });
        void emit("mori://listening", v);
      },
      onSpeakingChange: (v) => {
        setState(
          v ? "speaking" : assistantActiveRef.current ? "listening" : "idle",
        );
        void emit("mori://speaking", v);
      },
      onTranscript: (text) => {
        void runIslandTurn(text);
      },
      onError: (err) => {
        void emit("mori://voice-error", err.message);
      },
    });

    const unsubs = [
      listen<AvatarState>("mori://avatar-state", (e) => setState(e.payload)),
      listen<string>("mori://name", () => undefined),
      listen<string>("mori://island-status", (e) => {
        const line = (e.payload || "").trim();
        if (statusClearRef.current) {
          clearTimeout(statusClearRef.current);
          statusClearRef.current = null;
        }
        if (!line || line === "listo") {
          setStatus("");
          return;
        }
        setStatus(line.slice(0, 36));
        statusClearRef.current = setTimeout(() => setStatus(""), 4500);
      }),
      listen<{ ok?: boolean; word?: string }>("mori://island-flash", (e) => {
        const word = (e.payload?.word || "Listo").trim().slice(0, 18);
        const ok = e.payload?.ok !== false;
        if (flashClearRef.current) clearTimeout(flashClearRef.current);
        setFlash({ ok, word });
        setStatus(word);
        if (statusClearRef.current) clearTimeout(statusClearRef.current);
        statusClearRef.current = setTimeout(() => setStatus(""), 2800);
        flashClearRef.current = setTimeout(() => setFlash(null), 1600);
      }),
      listen("mori://island-expanded", () => {
        expandedRef.current = true;
        // Main owns the mic in extended window — stop island capture
        voiceEngine.stopAlwaysOn();
        setState("idle");
      }),
      listen("mori://island-companion", () => {
        expandedRef.current = false;
        // Reclaim mic immediately (don’t wait for a later mic-start race)
        void (async () => {
          if (!assistantActiveRef.current) return;
          const cfg = cfgRef.current;
          if (!cfg || cfg.autoListen === false) return;
          try {
            voiceEngine.arm();
            await voiceEngine.startAlwaysOn(cfg);
            setState("listening");
            agentLog("overlay.mic.reclaim", "companion");
          } catch (err) {
            agentLog("overlay.mic.reclaim.err", (err as Error).message);
          }
        })();
      }),
      listen<boolean>("mori://assistant-active", async (e) => {
        const on = !!e.payload;
        assistantActiveRef.current = on;
        if (statusClearRef.current) clearTimeout(statusClearRef.current);
        if (on) {
          voiceEngine.arm();
          setState("listening");
          setStatus("Activa");
          statusClearRef.current = setTimeout(() => setStatus(""), 2200);
          if (cfgRef.current && !expandedRef.current) {
            await voiceEngine.startAlwaysOn(cfgRef.current).catch(() => undefined);
          }
        } else {
          setStatus("Dormida");
          statusClearRef.current = setTimeout(() => setStatus(""), 2200);
          setState("idle");
          // Hard mic off — no wake-word while sleeping
          voiceEngine.sleepFully();
          await realtimeVoice.stop().catch(() => undefined);
        }
      }),
      listen<MoriConfig>("mori://mic-start", async (e) => {
        if (!assistantActiveRef.current) return;
        expandedRef.current = false;
        cfgRef.current = applyOverlayConfig(e.payload);
        try {
          voiceEngine.arm();
          await realtimeVoice.stop().catch(() => undefined);
          await voiceEngine.startAlwaysOn(e.payload);
          setState("listening");
        } catch (err) {
          void emit("mori://voice-error", (err as Error).message);
        }
      }),
      listen<MoriConfig>("mori://realtime-start", async (e) => {
        cfgRef.current = applyOverlayConfig(e.payload);
        try {
          voiceEngine.stopAlwaysOn();
          realtimeVoice.setHandlers({
            onTranscript: (text, role) => {
              if (role === "user" && text.trim()) {
                void emit("mori://user-transcript", text);
              }
            },
            onSpeakingChange: (v) => {
              setState(v ? "speaking" : "listening");
              void emit("mori://speaking", v);
            },
            onListeningChange: (v) => {
              setState(v ? "listening" : "idle");
              void emit("mori://listening", v);
            },
            onError: (err) => {
              void emit("mori://voice-error", err.message);
              void emit("mori://realtime-failed", err.message);
            },
          });
          await realtimeVoice.start(e.payload);
          if (!realtimeVoice.isActive()) {
            throw new Error("Realtime no quedó activo");
          }
          setState("listening");
          await emit("mori://realtime-ready", "ok");
        } catch (err) {
          const msg = (err as Error).message;
          await emit("mori://realtime-failed", msg);
          void emit("mori://voice-error", msg);
          setState("idle");
        }
      }),
      listen("mori://realtime-stop", () => {
        void realtimeVoice.stop();
      }),
      listen<MoriConfig>("mori://mic-force", async (e) => {
        if (!assistantActiveRef.current) return;
        cfgRef.current = applyOverlayConfig(e.payload);
        voiceEngine.arm();
        voiceEngine.forceWakeWordListen(e.payload);
        setState("listening");
      }),
      listen<MoriConfig>("mori://mic-config", async (e) => {
        cfgRef.current = applyOverlayConfig(e.payload);
        if (!e.payload || !assistantActiveRef.current) return;
        if (!voiceEngine.isAlwaysOn()) {
          voiceEngine.arm();
          await voiceEngine.startAlwaysOn(e.payload).catch(() => undefined);
          setState("listening");
        }
      }),
      listen("mori://mic-stop", () => {
        voiceEngine.sleepFully();
        setState("idle");
      }),
      listen("mori://mic-pause", () => voiceEngine.pauseListening()),
      listen("mori://mic-resume", () => {
        if (!assistantActiveRef.current) return;
        if (workBusyRef.current || voiceEngine.isSpeaking() || voiceEngine.isHandling()) {
          return;
        }
        voiceEngine.resumeListening();
      }),
      listen("mori://mic-unstick", () => {
        if (!assistantActiveRef.current) return;
        voiceEngine.unstick();
      }),
      listen<{ config: MoriConfig; text: string }>("mori://speak", async (e) => {
        try {
          await voiceEngine.speak(e.payload.config, e.payload.text);
        } finally {
          await emit("mori://speak-done");
        }
      }),
      listen("mori://speak-stop", () => {
        voiceEngine.stopSpeaking();
        if (voiceEngine.isAlwaysOn() && !workBusyRef.current) {
          voiceEngine.resumeListening();
        }
      }),
      listen("mori://mic-keepalive", () => {
        if (!assistantActiveRef.current || expandedRef.current) return;
        if (realtimeVoice.isActive()) return;
        if (workBusyRef.current || voiceEngine.isSpeaking() || voiceEngine.isHandling()) {
          return;
        }
        if (cfgRef.current && !voiceEngine.isAlwaysOn()) {
          void voiceEngine.startAlwaysOn(cfgRef.current).then(() => setState("listening"));
        } else if (voiceEngine.isAlwaysOn()) {
          voiceEngine.resumeListening();
        }
      }),
    ];

    // Ensure clicks work even if a prior park left ignore-cursor on
    void invoke("overlay_accept_clicks").catch(() => undefined);
    // Pin once on boot — do NOT re-pin on a timer (that undoes drag / voice move)
    void invoke("move_overlay", { direction: "island" }).catch(() => undefined);

    // Self-start mic from saved config so avatar listens even if main's mic-start
    // was emitted before this webview registered listeners.
    void (async () => {
      try {
        const { loadConfig } = await import("../core/config/store");
        const cfg = await loadConfig();
        cfgRef.current = applyOverlayConfig(cfg);
        void emit("mori://overlay-ready");
        if (
          assistantActiveRef.current &&
          !expandedRef.current &&
          cfg.autoListen !== false
        ) {
          voiceEngine.arm();
          await voiceEngine.startAlwaysOn(cfg);
          setState("listening");
        }
      } catch (err) {
        void emit("mori://overlay-ready");
        void emit("mori://voice-error", (err as Error).message);
      }
    })();

    const keep = window.setInterval(() => {
      if (!assistantActiveRef.current || expandedRef.current) return;
      if (realtimeVoice.isActive()) return;
      if (workBusyRef.current || voiceEngine.isSpeaking() || voiceEngine.isHandling()) {
        return;
      }
      if (!cfgRef.current) return;
      if (!voiceEngine.isAlwaysOn()) {
        voiceEngine.arm();
        void voiceEngine.startAlwaysOn(cfgRef.current).catch(() => undefined);
        setState("listening");
      } else if (!voiceEngine.isSpeaking() && !voiceEngine.isHandling()) {
        voiceEngine.resumeListening();
      }
    }, 5000);

    return () => {
      window.clearInterval(keep);
      if (dragTimer.current) clearTimeout(dragTimer.current);
      voiceEngine.stopAlwaysOn();
      void Promise.all(unsubs).then((fns) => fns.forEach((u) => u()));
    };
  }, []);

  // Eyes follow system cursor (works even when pointer is outside the tiny island)
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (!alive) return;
      try {
        const pos = await invoke<{ x: number; y: number }>("get_cursor_pos");
        const win = getCurrentWindow();
        const scale = await win.scaleFactor();
        const outer = await win.outerPosition();
        const size = await win.outerSize();
        // Cocoa Y is bottom-up; Tauri LogicalPosition is top-left. get_cursor_pos returns top-left screen px.
        const cx = outer.x / scale + size.width / scale / 2;
        const cy = outer.y / scale + size.height / scale / 2;
        const dx = (pos.x - cx) / 220;
        const dy = (pos.y - cy) / 160;
        const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
        setGaze({ x: clamp(dx, 1), y: clamp(dy, 1) });
      } catch {
        // ignore
      }
    };
    const id = window.setInterval(() => void tick(), 48);
    void tick();
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  // Focus / timer countdown on island (Troko-style)
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const { islandTimerLabel } = await import("../core/day/handlers");
        const line = await islandTimerLabel();
        if (alive) setTimerLabel(line);
      } catch {
        if (alive) setTimerLabel("");
      }
    };
    const id = window.setInterval(() => void tick(), 1000);
    void tick();
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  const showWide = Boolean(status || timerLabel || flash);

  // Expand width for status text — resize in place, never re-home
  useEffect(() => {
    void invoke("set_island_wide", { wide: showWide }).catch(() => undefined);
  }, [showWide]);

  const labelText = flash?.word || status || timerLabel;

  return (
    <div
      ref={islandRef}
      className={[
        "mori-island",
        "mori-island--fill",
        showWide ? "mori-island--wide" : "",
        active ? "mori-island--live" : "",
        listening ? "mori-island--listening" : "",
        speaking ? "mori-island--speaking" : "",
        thinking ? "mori-island--thinking" : "",
        flash ? (flash.ok ? "mori-island--flash-ok" : "mori-island--flash-alert") : "",
      ]
        .filter(Boolean)
        .join(" ")}
      title="Clic = abrir panel · Arrastra el borde para mover"
      style={
        {
          "--mori-amp": String(Math.min(1, Math.max(0, amp))),
          // Solid hit target — transparent pixels on macOS pass clicks through
          background: "#000",
          pointerEvents: "auto",
        } as CSSProperties
      }
      onMouseDown={(e) => {
        // Only drag from the left grip — clicks elsewhere open the panel
        const target = e.target as HTMLElement | null;
        if (!target?.closest?.("[data-mori-drag]")) return;
        if (dragTimer.current) clearTimeout(dragTimer.current);
        dragTimer.current = setTimeout(() => {
          void getCurrentWindow().startDragging();
        }, 160);
      }}
      onMouseUp={() => {
        if (dragTimer.current) {
          clearTimeout(dragTimer.current);
          dragTimer.current = null;
        }
      }}
      onMouseLeave={() => {
        if (dragTimer.current) {
          clearTimeout(dragTimer.current);
          dragTimer.current = null;
        }
      }}
      onClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest?.("[data-mori-drag]")) return;
        if (dragTimer.current) {
          clearTimeout(dragTimer.current);
          dragTimer.current = null;
        }
        // Single click opens full panel (double-click was unreliable with drag)
        void openExtended();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        void openExtended();
      }}
    >
      <div className="mori-island-inner">
        <span
          className="mori-island-grip"
          data-mori-drag
          data-tauri-drag-region
          title="Arrastrar"
          aria-hidden
        />
        {flash ? (
          <span
            className={`mori-island-check ${flash.ok ? "mori-island-check--ok" : "mori-island-check--alert"}`}
            aria-hidden
          >
            {flash.ok ? "✓" : "!"}
          </span>
        ) : (
          <RobotMark blink={listening || speaking} gaze={gaze} talking={speaking} amp={amp} />
        )}
        <span className="mori-island-waves" aria-hidden>
          <i style={{ animationDelay: "0ms" }} />
          <i style={{ animationDelay: "120ms" }} />
          <i style={{ animationDelay: "240ms" }} />
          <i style={{ animationDelay: "90ms" }} />
        </span>
        {labelText ? (
          <span className="mori-island-label">{labelText}</span>
        ) : null}
        <span
          className={`mori-island-dot ${active ? "mori-island-dot--on" : ""}`}
          aria-hidden
        />
      </div>
    </div>
  );
}

function RobotMark({
  blink = false,
  gaze = { x: 0, y: 0 },
  talking = false,
  amp = 0,
}: {
  blink?: boolean;
  gaze?: { x: number; y: number };
  talking?: boolean;
  amp?: number;
}) {
  // Pupils move toward cursor (max ~2.2px in viewBox units)
  const ex = gaze.x * 2.2;
  const ey = gaze.y * 1.8;
  const mouthOpen = talking ? 1.2 + amp * 2.2 : 0;

  return (
    <svg
      className={`mori-island-bot ${blink ? "mori-island-bot--blink" : ""}`}
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
    >
      <rect x="4.5" y="7.5" width="15" height="12.5" rx="4" fill="#f4f4f5" />
      <rect x="9.2" y="2.2" width="5.6" height="5.6" rx="1.8" fill="#f4f4f5" />
      <circle cx="12" cy="2.4" r="1.5" fill="#22c55e" />
      {/* Eye whites */}
      <circle cx="9.1" cy="12.8" r="2.15" fill="#fff" />
      <circle cx="14.9" cy="12.8" r="2.15" fill="#fff" />
      {/* Pupils — follow cursor */}
      <circle
        className="mori-island-eye"
        cx={9.1 + ex}
        cy={12.8 + ey}
        r="1.15"
        fill="#111"
      />
      <circle
        className="mori-island-eye"
        cx={14.9 + ex}
        cy={12.8 + ey}
        r="1.15"
        fill="#111"
      />
      {/* Mouth */}
      {talking ? (
        <ellipse
          cx="12"
          cy="17.2"
          rx={2.4 + amp}
          ry={1.1 + mouthOpen * 0.35}
          fill="#111"
        />
      ) : (
        <path
          d="M9.1 16.4c.95.75 1.9 1.05 2.9 1.05s1.95-.3 2.9-1.05"
          stroke="#111"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
