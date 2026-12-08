/**
 * Pre-build smoke tests — run BEFORE tauri build.
 * Verifies voice command routing stays active (listen → parse → act).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { detectTypeIntoApp } from "../src/core/commands/typeIntoApp.ts";
import { detectScreenCopy } from "../src/core/commands/screenRead.ts";
import {
  mentionsAssistantName,
  nameAliases,
  parseVoiceCommand,
} from "../src/core/commands/voiceCommands.ts";
import {
  MORI_TOOLS,
  toOpenAiTools,
  toolRequiresConfirm,
} from "../src/core/agent/tools.ts";
import { DEFAULT_CONFIG } from "../src/core/types.ts";
import { isAddressedToAssistant } from "../src/core/voice/intelligence/intent.ts";
import {
  containsWakeCoaching,
  stripWakeCoaching,
  toSpokenText,
} from "../src/core/voice/customVoice.ts";

let failed = 0;

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAIL  ${msg}`);
    failed += 1;
  } else {
    console.log(`OK    ${msg}`);
  }
}

const cfg = {
  ...DEFAULT_CONFIG,
  assistantName: "Noelia",
  onboardingComplete: true,
  autoListen: true,
  speakReplies: true,
};

const typeCases = [
  "escribe hola en el chat",
  "escribe hola en telegram",
  "escribe buenas en cualquier chat",
  "manda hola en el chat abierto",
  "escribe prueba en whatsapp",
  "escribe en el chat de telegram lo miraste",
  "escribe en telegram lo miraste",
  "esribie en chat lo miraste",
  "noe escribe en el chat de telegram lo miraste",
];
for (const phrase of typeCases) {
  const hit = detectTypeIntoApp(phrase);
  assert(!!hit && hit.app.length > 0, `type_in_app ← “${phrase}”`);
}

const typeHit = detectTypeIntoApp("escribe hola en el chat");
assert(!!typeHit && typeHit.text.includes("hola"), "body extracts “hola”");
assert(!!typeHit && typeHit.app === "Telegram", "default chat app = Telegram");
const miraste = detectTypeIntoApp("escribe en el chat de telegram lo miraste");
assert(!!miraste && /miraste/.test(miraste.text), "body after ‘en chat de telegram’");

assert(parseVoiceCommand("abre telegram", cfg).type === "open", "open telegram");
assert(
  parseVoiceCommand("cierra telegram", cfg).type === "quit",
  "cierra telegram → quit",
);
{
  const q = parseVoiceCommand("cierra telegram", cfg);
  assert(
    q.type === "quit" && q.target === "Telegram",
    "cierra telegram target Telegram",
  );
}
assert(
  parseVoiceCommand("sierra chrome", cfg).type === "quit",
  "STT sierra chrome → quit",
);
assert(
  parseVoiceCommand("cierra telefonos", cfg).type === "quit",
  "cierra telefonos → Telegram quit",
);
assert(
  parseVoiceCommand("busca gatos en youtube", cfg).type === "web_search",
  "web search",
);

// Native quit must not hang on System Events Automation dialogs
const quitRust = readFileSync(
  resolve(import.meta.dirname, "../src-tauri/src/commands/system.rs"),
  "utf8",
);
assert(
  quitRust.includes("run_osascript_timeout"),
  "quit uses osascript timeout helper",
);
assert(
  quitRust.includes("is_app_running_fast"),
  "quit detects via pgrep/pkill only",
);
assert(
  !/System Events[\s\S]{0,80}contains/.test(quitRust) ||
    quitRust.includes("NEVER System Events"),
  "quit must not block on System Events contains-check",
);
assert(quitRust.includes('pkill").args(["-9"'), "quit force via pkill -9");
assert(
  /No pude cerrar/.test(
    readFileSync(resolve(import.meta.dirname, "../src/App.tsx"), "utf8"),
  ),
  "main reports honest quit failure",
);

const screen = detectScreenCopy("lee la pantalla");
assert(!!screen, "screen_copy detect");
assert(
  parseVoiceCommand("copia la pantalla a notas", cfg).type === "screen_copy",
  "screen_copy command",
);

const typedCmd = parseVoiceCommand("escribe hola en el chat", cfg);
assert(typedCmd.type === "type_in_app", "parseVoiceCommand type_in_app");

assert(
  parseVoiceCommand("oye noelia", cfg).type === "activate" ||
    parseVoiceCommand("noelia activa", cfg).type === "activate",
  "activate by name",
);

// Must NOT sleep on casual “apaga/duerme/calla” in a longer sentence
assert(
  parseVoiceCommand("apaga el volumen", cfg).type !== "deactivate",
  "apaga el volumen ≠ sleep assistant",
);
assert(
  parseVoiceCommand("no duerme mucho", cfg).type !== "deactivate",
  "duerme mid-sentence ≠ sleep",
);
assert(parseVoiceCommand("desactiva", cfg).type === "deactivate", "bare desactiva");
assert(
  parseVoiceCommand("duermete", cfg).type === "deactivate",
  "bare duermete sleeps",
);
assert(
  parseVoiceCommand("noelia duerme", cfg).type === "deactivate",
  "name + duerme sleeps",
);

// Spoken wake-coaching must never reach TTS
assert(
  containsWakeCoaching("Me voy a dormir. Pulsa Activar cuando me necesites."),
  "detect Pulsa Activar nag",
);
assert(
  containsWakeCoaching('Durmiendo. Di "Noe activa" para despertarme.'),
  "detect Di Noe activa nag",
);
assert(containsWakeCoaching("Say noe activate to wake me."), "detect noe activate");
assert(
  stripWakeCoaching("Vale. Pulsa Activar cuando me necesites.") === "Vale.",
  "strip keeps Vale, drops Activar sentence",
);
assert(
  toSpokenText("Me duermo. Di Noe activa.") === "Me duermo.",
  "toSpokenText drops Di Noe activa",
);
assert(
  toSpokenText("Pulsa Activar para despertarme.") === "",
  "pure wake nag → silent TTS",
);
assert(
  !containsWakeCoaching("Aquí estoy. Te escucho."),
  "wake greeting is not coaching",
);
assert(
  !containsWakeCoaching("Hola, soy Noelia. Dime."),
  "intro Dime. is not coaching",
);

// Hardcoded sleep nags must stay gone from sources
const appSrc = readFileSync(
  resolve(import.meta.dirname, "../src/App.tsx"),
  "utf8",
);
const companionSrc = readFileSync(
  resolve(import.meta.dirname, "../src/core/agent/companionWork.ts"),
  "utf8",
);
const voiceUiSrc = readFileSync(
  resolve(import.meta.dirname, "../src/ui/VoiceControls.tsx"),
  "utf8",
);
assert(
  !/\b(speak|say|notify)\s*\([^)]*Pulsa Activar/i.test(appSrc) &&
    !/\b(speak|say|notify)\s*\([^)]*Pulsa Activar/i.test(companionSrc),
  "no speak/say/notify Pulsa Activar",
);
assert(
  !/\b(speak|say|notify)\s*\([^)]*para despertarme/i.test(appSrc) &&
    !/\b(speak|say|notify)\s*\([^)]*para despertarme/i.test(companionSrc),
  "no speak/say/notify para despertarme",
);
assert(
  !/me duermo|me voy a dormir/i.test(
    appSrc.match(/sleepAssistant[\s\S]{0,400}/)?.[0] || "",
  ),
  "sleepAssistant body has no sleep spoken line",
);
assert(!/pulsa Activar/i.test(voiceUiSrc), "VoiceControls status has no pulsa Activar");
assert(
  /Silent on purpose|never say/i.test(appSrc),
  "sleepAssistant stays silent on purpose",
);
assert(
  /Silent sleep|stopSpeaking/i.test(companionSrc),
  "companion deactivate silent",
);

assert(cfg.autoListen === true, "autoListen default ON");
assert(cfg.speakReplies === true, "speakReplies default ON");

// Engine must keep unstick / resume (don't import — pulls Tauri APIs)
const engineSrc = readFileSync(
  resolve(import.meta.dirname, "../src/core/voice/engine.ts"),
  "utf8",
);
assert(engineSrc.includes("async startAlwaysOn"), "engine.startAlwaysOn present");
assert(engineSrc.includes("resumeListening()"), "engine.resumeListening present");
assert(engineSrc.includes("unstick()"), "engine.unstick present");
assert(engineSrc.includes("getUserMedia"), "engine uses getUserMedia");

const overlaySrc = readFileSync(
  resolve(import.meta.dirname, "../src-tauri/src/commands/overlay.rs"),
  "utf8",
);
assert(
  overlaySrc.includes("resignKeyWindow"),
  "overlay demotes key window (keyboard safe)",
);
assert(
  !/set_position\(PhysicalPosition::new\(-4000/.test(overlaySrc),
  "overlay does NOT park off-screen (mic killer)",
);
assert(overlaySrc.includes("main.center()"), "park keeps host centered on-screen");
assert(overlaySrc.includes("apply_companion_chrome"), "companion chrome helper");
assert(overlaySrc.includes("mic_host_health"), "mic_host_health command");
assert(overlaySrc.includes("COMPANION_MODE"), "companion mode flag");
assert(
  overlaySrc.includes("if !is_companion()") || overlaySrc.includes("if !is_companion()"),
  "wake skips when extended",
);
assert(!/\.orderBack\(/.test(overlaySrc), "no orderBack call (mic killer)");
assert(engineSrc.includes("switchToRemoteHost"), "main hands mic to overlay");
const overlayApp = readFileSync(
  resolve(import.meta.dirname, "../src/overlay/OverlayApp.tsx"),
  "utf8",
);
assert(overlayApp.includes("mori://mic-start"), "overlay hosts mic in icon mode");
assert(overlayApp.includes("startAlwaysOn"), "overlay starts voice engine");
assert(
  parseVoiceCommand("modo extendido", cfg).type === "settings" ||
    parseVoiceCommand("abre modo extendido", cfg).type === "settings" ||
    parseVoiceCommand("abre ajustes", cfg).type === "settings",
  "voice opens extended/settings",
);

// Name-gated wake
assert(mentionsAssistantName("noe abre telegram", cfg), "name in “noe abre…”");
assert(!mentionsAssistantName("abre telegram", cfg), "NO name in bare “abre…”");
assert(
  isAddressedToAssistant("abre telegram", cfg, {
    assistantActive: true,
    pendingConfirm: false,
  }) === false,
  "bare command not addressed",
);
assert(
  isAddressedToAssistant("noe abre telegram", cfg, {
    assistantActive: true,
    pendingConfirm: false,
  }) === true,
  "named command addressed",
);
assert(
  nameAliases(cfg).includes("noe") && nameAliases(cfg).includes("noelia"),
  "aliases from configured name",
);
assert(!nameAliases({ ...cfg, assistantName: "Luna" }).includes("mori"), "no hard-coded mori");

// Work assistant: Safari / selection / paste / reminders
const leeSafari = detectScreenCopy("lee safari");
assert(!!leeSafari && leeSafari.source === "browser", "lee safari → browser");
assert(leeSafari?.browserApp === "Safari", "lee safari → browserApp Safari");
assert(
  parseVoiceCommand("noe lee safari", cfg).type === "screen_copy",
  "parse lee safari",
);
assert(
  parseVoiceCommand("lia lee safari", cfg).type === "screen_copy",
  "STT lia → name + lee safari",
);
assert(mentionsAssistantName("lia lee safari", cfg), "lia counts as Noelia");

assert(parseVoiceCommand("abre signal", cfg).type === "open", "open Signal");
assert(parseVoiceCommand("abre excel", cfg).type === "open", "open Excel");
assert(parseVoiceCommand("abre anydesk", cfg).type === "open", "open AnyDesk");
assert(parseVoiceCommand("abre canva", cfg).type === "open", "open Canva");
assert(
  parseVoiceCommand("abre el navegador", cfg).type === "open",
  "open navegador → Safari",
);

const selNote = detectScreenCopy(
  "copia lo seleccionado y pegalo en una nota nueva",
);
assert(!!selNote && selNote.source === "selection", "selection → Notes source");
assert(
  !!selNote &&
    selNote.destination.kind === "app" &&
    selNote.destination.app === "Notes",
  "selection → Notes app",
);

const pegalo = detectScreenCopy("pegalo en telegram");
assert(!!pegalo && pegalo.source === "clipboard", "pegalo en telegram → clipboard");
assert(
  pegalo?.destination.kind === "app" && pegalo.destination.app === "Telegram",
  "pegalo → Telegram",
);
assert(
  pegalo?.destination.kind === "app" && pegalo.destination.pressEnter === false,
  "pegalo en telegram must NOT auto-send",
);
const mandalo = detectScreenCopy("copia lo seleccionado y mandalo a telegram");
assert(
  !!mandalo &&
    mandalo.destination.kind === "app" &&
    mandalo.destination.pressEnter === true,
  "mandalo a telegram → send with Enter",
);
assert(
  parseVoiceCommand("noe pegalo en telegram", cfg).type === "screen_copy",
  "parse pegalo en telegram",
);

const pegaEsto = detectTypeIntoApp("pega esto en telegram");
assert(
  pegaEsto === null,
  "pega esto en telegram must NOT type literal “esto” (screen_copy owns it)",
);
assert(
  detectScreenCopy("pega esto en telegram")?.source === "clipboard",
  "pega esto → clipboard screen_copy",
);

const rem = parseVoiceCommand("crea un recordatorio comprar leche", cfg);
assert(rem.type === "create_reminder", "create reminder command");
if (rem.type === "create_reminder") {
  assert(/leche/.test(rem.title), "reminder title extracts body");
}

const noteCreate = parseVoiceCommand("crea una nota reunion manana", cfg);
assert(
  noteCreate.type === "type_in_app" &&
    noteCreate.type === "type_in_app" &&
    noteCreate.target === "Notes" &&
    noteCreate.newDocument === true,
  "crea una nota → Notes new doc",
);

// Brain / Agent tools catalog
assert(MORI_TOOLS.some((t) => t.name === "open_app_or_url"), "tool open_app_or_url");
assert(MORI_TOOLS.some((t) => t.name === "type_in_app"), "tool type_in_app");
assert(MORI_TOOLS.some((t) => t.name === "read_browser"), "tool read_browser");
assert(MORI_TOOLS.some((t) => t.name === "get_front_app"), "tool get_front_app");
assert(toOpenAiTools().every((t) => t.type === "function"), "OpenAI tools shape");
const typeTool = MORI_TOOLS.find((t) => t.name === "type_in_app")!;
assert(
  /pressEnter=false|Default pressEnter=false|pressEnter false/i.test(
    typeTool.description,
  ),
  "type_in_app docs default pressEnter false",
);
assert(toolRequiresConfirm("quit_app", {}), "quit_app requires confirm");
assert(toolRequiresConfirm("run_shell", { command: "ls" }), "run_shell requires confirm");
assert(
  toolRequiresConfirm("desktop_action", { action: "lock" }),
  "desktop lock requires confirm",
);
assert(
  !toolRequiresConfirm("desktop_action", { action: "copy" }),
  "desktop copy no confirm",
);
assert(!toolRequiresConfirm("open_app_or_url", { target: "Telegram" }), "open no confirm");

if (failed > 0) {
  console.error(`\nPreflight FAILED: ${failed} check(s)`);
  process.exit(1);
}
console.log("\nPreflight PASSED — safe to compile.");
