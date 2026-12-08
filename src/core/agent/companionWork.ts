import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import {
  assistantName,
  isSleepWakeCommand,
  parseVoiceCommand,
  stripAssistantName,
} from "../commands/voiceCommands";
import { detectDayCommand, runDayCommand } from "../day";
import { flashIslandOk } from "../day/islandFlash";
import { agentLog } from "../debugLog";
import type { MoriConfig } from "../types";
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

  // ── Sleep mode: mic stays on for wake word ONLY ──
  if (!assistantOn) {
    if (isSleepWakeCommand(raw, config) || isSleepWakeCommand(named || "", config)) {
      try {
        voiceEngine.pauseListening();
        await flashIslandOk("Activa");
        await emit("mori://assistant-active", true);
        await say("Aquí estoy. Te escucho.");
        return true;
      } catch {
        voiceEngine.resumeListening();
        return "silent";
      }
    }
    // Ignore ambient speech — do not run commands, do not talk, do not forward
    agentLog("companion.sleep.ignore", raw.slice(0, 80));
    voiceEngine.resumeListening();
    return "silent";
  }

  // Wake / sleep on the island itself (don't depend on parked main)
  if (cmd.type === "activate") {
    try {
      voiceEngine.pauseListening();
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
      voiceEngine.pauseListening();
      await flashIslandOk("Dormida");
      await emit("mori://assistant-active", false);
      await say("Me voy a dormir. Di mi nombre y activa cuando me necesites.");
      return true;
    } catch {
      voiceEngine.resumeListening();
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

  // Weather / time / date / where — answer on the island (no main/brain needed)
  if (cmd.type === "none") {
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

    // Free chat → only if user allowed cloud (privacy posture)
    const cloudOk = config.allowCloudChat === true && Boolean(config.apiKey);
    if (cloudOk && ask.length >= 2) {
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
    if (
      config.apiKey &&
      config.allowCloudChat !== true &&
      ask.length >= 8 &&
      /\?|^(por\s+que|porque|que\s+es|qué\s+es|como\s+|cómo\s+|expl[ií]ca|dime)/i.test(
        ask,
      )
    ) {
      voiceEngine.pauseListening();
      await say(
        "Chat en la nube está desactivado. Actívalo en Ajustes → Privacidad, o dame una orden: tarea, enfoque, ordenar escritorio…",
      );
      return true;
    }
    return false;
  }

  try {
    voiceEngine.pauseListening();

    if (cmd.type === "open") {
      await say(`Abro ${cmd.label}.`);
      await invoke("open_external", { target: cmd.target });
      await flashIslandOk("Abierto");
      return true;
    }

    if (cmd.type === "quit") {
      try {
        await invoke("quit_app", { name: cmd.target });
      } catch {
        // App often already closed; helper processes can make quit_app throw
      }
      await say(`Cierro ${cmd.label}.`);
      await flashIslandOk("Cerrado");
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
      await say(`${cmd.label}.`);
      await invoke("desktop_action", { action: cmd.action });
      await flashIslandOk("Listo");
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
