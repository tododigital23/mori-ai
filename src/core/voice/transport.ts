import { emit, listen } from "@tauri-apps/api/event";
import type { MoriConfig } from "../types";
import { getAiProvider } from "../ai/provider";
import { realtimeVoice } from "../ai/realtime";
import { voiceEngine } from "./engine";

function waitEvent<T>(name: string, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = window.setTimeout(() => {
      if (done) return;
      done = true;
      void un.then((u) => u());
      reject(new Error(`Timeout ${name}`));
    }, ms);
    const un = listen<T>(name, (e) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      void un.then((u) => u());
      resolve(e.payload);
    });
  });
}

/**
 * Extended window: classic pipeline by default.
 * Realtime only if enabled and handshake succeeds.
 */
export async function startLocalVoice(config: MoriConfig): Promise<"realtime" | "pipeline"> {
  await emit("mori://realtime-stop");
  await emit("mori://mic-stop");
  await realtimeVoice.stop().catch(() => undefined);
  voiceEngine.clearRemoteHost();
  voiceEngine.stopAlwaysOn();
  // startAlwaysOn is a silent no-op when disarmed — extended mode looked “deaf”
  voiceEngine.arm();

  if (config.voiceMode === "realtime" && config.apiKey) {
    try {
      await getAiProvider().createRealtimeClientSecret(config);
      realtimeVoice.setHandlers({
        onError: (err) => console.warn("realtime", err.message),
      });
      await realtimeVoice.start(config);
      if (realtimeVoice.isActive()) return "realtime";
    } catch (err) {
      console.warn("Realtime fallback → pipeline", err);
      await realtimeVoice.stop().catch(() => undefined);
    }
  }

  await voiceEngine.startAlwaysOn({ ...config, voiceMode: "pipeline" });
  return "pipeline";
}

/**
 * Avatar/icon: overlay hosts voice. Fall back to pipeline if Realtime fails.
 */
export async function startCompanionVoice(config: MoriConfig): Promise<"realtime" | "pipeline"> {
  // Keep overlay mic alive: do NOT emit mic-stop here (it sleepFully'd the island
  // and raced with mic-start → avatar mode went deaf).
  voiceEngine.arm();
  voiceEngine.stopAlwaysOn();
  await realtimeVoice.stop().catch(() => undefined);
  await emit("mori://realtime-stop");

  if (config.voiceMode === "realtime" && config.apiKey) {
    try {
      await getAiProvider().createRealtimeClientSecret(config);
      voiceEngine.markRemoteHost(config);
      const readyP = waitEvent<string>("mori://realtime-ready", 10_000);
      const failP = waitEvent<string>("mori://realtime-failed", 10_000).then((msg) => {
        throw new Error(msg || "Realtime falló");
      });
      await emit("mori://realtime-start", config);
      await Promise.race([readyP, failP]);
      return "realtime";
    } catch (err) {
      console.warn("Realtime companion fallback → pipeline", err);
      await emit("mori://realtime-stop");
      await realtimeVoice.stop().catch(() => undefined);
    }
  }

  await voiceEngine.switchToRemoteHost({ ...config, voiceMode: "pipeline" });
  return "pipeline";
}

export async function stopAllVoice() {
  await emit("mori://realtime-stop");
  await emit("mori://mic-stop");
  await realtimeVoice.stop().catch(() => undefined);
  voiceEngine.stopAlwaysOn();
}
