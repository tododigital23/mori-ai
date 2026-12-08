import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import {
  assistantName,
  parseVoiceCommand,
  stripAssistantName,
} from "../commands/voiceCommands";
import { detectDayCommand, runDayCommand } from "../day";
import { flashIslandOk } from "../day/islandFlash";
import { agentLog } from "../debugLog";
import type { MoriConfig } from "../types";
import { looksLikeIntentionalSpeech } from "../voice/transcriptFilter";
import { voiceEngine } from "../voice/engine";

/** true = did work (log to chat); "silent" = swallowed (sleep ignore); false = forward to main */
export type CompanionResult = boolean | "silent";

/**
 * Fast work path for the floating island (Xiaozhi-style):
 * overlay owns the mic → execute open/type/move here so small mode
 * never depends on the hidden main window event bridge.
 */
export async function runCompanionWork(
  raw: string,
  config: MoriConfig,
  onStatus?: (s: string) => void,
  opts?: { active?: boolean },
): Promise<CompanionResult> {
  const assistantOn = opts?.active !== false;
  const named = stripAssistantName(raw, config);
  // Prefer text without wake-name so “Noe/No, escribe…” doesn’t become body “no”
  let cmd = parseVoiceCommand(named || raw, config);
  if (cmd.type === "none") {
    cmd = parseVoiceCommand(raw, config);
  }
  agentLog("companion.heard", { raw, named, cmd, assistantOn });

  const say = async (line: string) => {
    onStatus?.(line.slice(0, 42));
    if (config.speakReplies !== false) {
      try {
        await voiceEngine.speak(config, line);
      } catch {
        voiceEngine.resumeListening();
      }
    } else {
      await new Promise((r) => window.setTimeout(r, 400));
      voiceEngine.resumeListening();
    }
  };

  const ask = (named || raw).trim();

  // ── Sleep mode: mic should be off; ignore any stray transcript ──
  if (!assistantOn) {
    agentLog("companion.sleep.ignore", raw.slice(0, 80));
    voiceEngine.sleepFully();
    return "silent";
  }

  // Wake / sleep on the island itself (don't depend on parked main)
  if (cmd.type === "activate") {
    try {
      voiceEngine.arm();
      await flashIslandOk("Activa");
      await emit("mori://assistant-active", true);
      await say("Aquí estoy. Te escucho.");
      return true;
    } catch {
      voiceEngine.resumeListening();
      return true;
    }
  }
  if (cmd.type === "deactivate") {
    try {
      // Silent sleep — never coach wake / Activar out loud
      voiceEngine.stopSpeaking();
      await flashIslandOk("Dormida");
      await emit("mori://assistant-active", false);
      voiceEngine.sleepFully();
      await emit("mori://mic-stop");
      return true;
    } catch {
      voiceEngine.sleepFully();
      void emit("mori://mic-stop");
      return true;
    }
  }

  // Troko day loop before free chat / brain
  const dayCmd =
    detectDayCommand(named || raw) || detectDayCommand(raw);
  if (dayCmd) {
    try {
      voiceEngine.pauseListening();
      const result = await runDayCommand(dayCmd);
      if (result.handled) {
        agentLog("companion.day", dayCmd.type);
        await say(result.spoken);
        return true;
      }
    } catch (err) {
      agentLog("companion.day.err", (err as Error).message);
      voiceEngine.pauseListening();
      await say(`No pude: ${(err as Error).message}`.slice(0, 140));
      return true;
    }
  }

  // Ambient / phantom STT → ignore; intentional speech must get a reply or forward
  if (cmd.type === "none") {
    if (!looksLikeIntentionalSpeech(ask)) {
      agentLog("companion.ignore.noise", ask.slice(0, 80));
      voiceEngine.resumeListening();
      return "silent";
    }

    try {
      const { answerFastFact } = await import("../info/liveContext");
      const fact = await answerFastFact(
        ask,
        config.city || "Guadalajara, Spain",
        config.useLiveLocation !== false,
        "es",
      );
      if (fact) {
        agentLog("companion.fact", fact);
        voiceEngine.pauseListening();
        await flashIslandOk("Listo");
        await say(fact);
        return true;
      }
    } catch (err) {
      agentLog("companion.fact.err", (err as Error).message);
    }

    // Free chat: local LLM, or cloud if opted-in. Avatar mode must answer —
    // the old "realQuestion + 3 words" gate made the island look deaf.
    const chatOk =
      config.voiceBackend === "local" ||
      (config.allowCloudChat === true && Boolean(config.apiKey)) ||
      Boolean(config.apiKey);
    const greeting =
      /^(hola|hey|buenas|buenos\s+dias|buenas\s+tardes|buenas\s+noches|que\s+tal|qué\s+tal)([.!?]|$)/i.test(
        ask,
      );
    if (greeting) {
      voiceEngine.pauseListening();
      await say("Hola. Dime.");
      return true;
    }
    if (chatOk) {
      try {
        voiceEngine.pauseListening();
        const { runBrainTurn } = await import("../ai/brain");
        agentLog("companion.brain.start", ask);
        const brain = await runBrainTurn(config, ask, [], undefined);
        const text = (brain.text || "").trim();
        agentLog("companion.brain.ok", text.slice(0, 120));
        if (text) {
          await flashIslandOk("Listo");
          await say(text);
          return true;
        }
        voiceEngine.resumeListening();
        return true;
      } catch (err) {
        agentLog("companion.brain.err", (err as Error).message);
        voiceEngine.pauseListening();
        await say("Perdona, no pude responder. Prueba otra vez.");
        return true;
      }
    }

    // No LLM available → forward to main (full command pipeline) instead of silence
    agentLog("companion.forward.main", ask.slice(0, 80));
    return false;
  }

  try {
    voiceEngine.pauseListening();

    if (cmd.type === "open") {
      // Action FIRST — awaiting TTS before open left “abre …” hanging in extended races
      agentLog("companion.open.start", { target: cmd.target, label: cmd.label });
      try {
        await invoke("open_external", { target: cmd.target });
        agentLog("companion.open.ok", cmd.target);
        await flashIslandOk("Abierto");
        await say(`Abro ${cmd.label}.`);
      } catch (err) {
        agentLog("companion.open.err", (err as Error).message);
        await say(`No pude abrir ${cmd.label}.`);
      }
      return true;
    }

    if (cmd.type === "quit") {
      agentLog("companion.quit.start", { target: cmd.target, label: cmd.label });
      try {
        const result = await invoke<string>("quit_app", { name: cmd.target });
        agentLog("companion.quit.ok", result || cmd.target);
        await flashIslandOk("Cerrado");
        await say(result?.trim() || `Cierro ${cmd.label}.`);
      } catch (err) {
        const msg = (err as Error).message || String(err);
        agentLog("companion.quit.err", msg);
        // Honest failure — do not flash “Cerrado” / say Cierro when native quit failed
        await say(`No pude cerrar ${cmd.label}.`.slice(0, 140));
      }
      return true;
    }

    if (cmd.type === "move") {
      try {
        await invoke("move_overlay", { direction: cmd.direction });
        await say("Me muevo.");
        await flashIslandOk("Listo");
      } catch (err) {
        agentLog("companion.move.err", (err as Error).message);
        await say("No pude moverme ahí.");
      }
      return true;
    }

    if (cmd.type === "screen_copy") {
      try {
        const { resolveScreenText } = await import("../commands/readScreenText");
        const text = await resolveScreenText(config, cmd.cmd);
        if (cmd.cmd.destination.kind === "speak") {
          await flashIslandOk("Leído");
          await say(text.length > 420 ? `${text.slice(0, 420)}…` : text);
          return true;
        }
        if (cmd.cmd.destination.kind === "clipboard") {
          await invoke("set_clipboard_text", { text });
          await flashIslandOk("Copiado");
          await say("Listo — está en el portapapeles.");
          return true;
        }
        const dest = cmd.cmd.destination;
        await invoke("set_clipboard_text", { text });
        await invoke("type_in_app", {
          app: dest.app,
          text,
          newDocument: dest.newDocument,
          pressEnter: dest.pressEnter,
        });
        await flashIslandOk("Pegado");
        await say(`Listo: pegado en ${dest.label}.`);
      } catch (err) {
        await say(`No pude leerlo: ${(err as Error).message}`.slice(0, 160));
      }
      return true;
    }

    if (cmd.type === "settings") {
      await say("Abro el panel.");
      await emit("mori://island-expanded");
      voiceEngine.stopAlwaysOn();
      await invoke("show_main_window");
      await emit("mori://expanded");
      return true;
    }

    if (cmd.type === "web_search") {
      await say(`Busco ${cmd.query}.`);
      try {
        await invoke("open_url_in_app", { app: cmd.browser, url: cmd.url });
      } catch {
        await invoke("open_external", { target: cmd.url });
      }
      await flashIslandOk("Busco");
      return true;
    }

    if (cmd.type === "create_reminder") {
      const title = cmd.title.trim();
      if (!title) {
        await say("¿Qué añado a Recordatorios?");
        return true;
      }
      await say(`Recordatorio: ${title}.`);
      await invoke("create_reminder", { title });
      await flashIslandOk("Anotado");
      return true;
    }

    if (cmd.type === "type_in_app") {
      const ax = await invoke<boolean>("check_accessibility").catch(() => false);
      agentLog("companion.type.ax", { ax, app: cmd.target, text: cmd.text });
      if (!ax) {
        const tip =
          "Hace falta Accesibilidad. Quita MORI AI de la lista, añade /Applications/MORI AI.app y actívalo.";
        onStatus?.("accesibilidad");
        await say(tip);
        void invoke("request_accessibility").catch(() => undefined);
        return true;
      }
      const { resolveTextToType } = await import("../commands/typeIntoApp");
      const payload = resolveTextToType(cmd.text);
      if (!payload.trim()) {
        await say(`¿Qué escribo en ${cmd.label}? Di: escribe hola en telegram`);
        return true;
      }
      await say(`Escribo: ${payload}`);
      try {
        await invoke("open_external", { target: cmd.target });
      } catch {
        // ignore
      }
      const result = await invoke<string>("type_in_app", {
        app: cmd.target,
        text: payload,
        newDocument: cmd.newDocument,
        pressEnter: cmd.pressEnter,
      });
      agentLog("companion.type.ok", { result, payload, raw: cmd.text });
      onStatus?.("escrito");
      await flashIslandOk("Escrito");
      return true;
    }

    if (cmd.type === "desktop" && !cmd.confirm) {
      const result = await invoke<string>("desktop_action", {
        action: cmd.action,
      });
      await flashIslandOk(
        cmd.action.includes("brew")
          ? "Brew"
          : cmd.action.includes("update")
            ? "Apps"
            : "Listo",
      );
      await say(result || `${cmd.label}.`);
      return true;
    }

    voiceEngine.resumeListening();
    return false;
  } catch (err) {
    const msg = (err as Error).message || String(err);
    agentLog("companion.err", msg);
    onStatus?.(msg.toLowerCase().includes("accesib") ? "falta Accesibilidad" : "error");
    const n = assistantName(config);
    try {
      await voiceEngine.speak(config, `${n}: no pude. ${msg.slice(0, 120)}`);
    } catch {
      voiceEngine.resumeListening();
    }
    return true;
  }
}
