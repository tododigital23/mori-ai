import type { MoriConfig } from "../types";
import { detectAppControl, detectQuitApp } from "./apps";
import { detectDesktopCommand, detectLocationCommand, detectShellCommand } from "./desktopControl";
import { detectScreenCopy, type ScreenCopyCommand } from "./screenRead";
import { detectTypeIntoApp } from "./typeIntoApp";
import { detectWebSearch } from "./webSearch";
import { detectWorkCreate } from "./workCreate";

export type VoiceCommand =
  | { type: "activate" }
  | { type: "deactivate" }
  | { type: "rename"; name: string }
  | { type: "move"; direction: string }
  | { type: "settings" }
  /** Open URL or macOS app / bring to front */
  | { type: "open"; target: string; label: string }
  /** Quit a specific macOS app */
  | { type: "quit"; target: string; label: string }
  /** Read screen / clipboard and paste into Notes, Telegram, etc. */
  | { type: "screen_copy"; cmd: ScreenCopyCommand }
  /** Create a macOS Reminders item via AppleScript */
  | { type: "create_reminder"; title: string }
  /** Type / send text into an app (Telegram, Notes…) */
  | {
      type: "type_in_app";
      target: string;
      label: string;
      text: string;
      newDocument: boolean;
      pressEnter: boolean;
    }
  /** Open browser + search (Google/YouTube/…) */
  | {
      type: "web_search";
      url: string;
      browser: string;
      query: string;
      label: string;
    }
  | { type: "desktop"; action: string; label: string; confirm?: boolean }
  | { type: "location"; action: "where" | "enable" | "disable" | "permissions" | "ultra_permissions" }
  | { type: "shell"; command: string }
  | { type: "none" };

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function assistantName(config: MoriConfig): string {
  return (config.assistantName || "Mori").trim() || "Mori";
}

function normalize(text: string) {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.,!?;:¡¿]+/g, " ")
    .replace(/\s+/g, " ")
    // STT: “habre/hable teléfonos” → “abre telegram”
    .replace(/\b(habre|hable|apre|abra)\b/g, "abre")
    .replace(/\b(telefonos?|telegraf|telegra[mn])\b/g, "telegram")
    .replace(/\bsierra\b/g, "cierra")
    .trim();
}

/**
 * Wake aliases from the configured name only ("Noelia" → noelia, noe).
 * Does NOT keep hard-coded "mori" — only the name the user set.
 */
export function nameAliases(config: MoriConfig): string[] {
  const full = normalize(assistantName(config));
  const out = new Set<string>();
  if (full) out.add(full);
  const first = full.split(/\s+/)[0] || full;
  if (first) out.add(first);
  // Short form: Noelia → noe, Marina → mar (length ≥ 3)
  if (first.length >= 4) out.add(first.slice(0, 3));
  if (first.length >= 5) out.add(first.slice(0, 4));
  // Common STT mishearings of this name
  for (const a of [...out]) {
    for (const v of sttVariantsFor(a)) out.add(v);
  }
  return [...out].filter((a) => a.length >= 2);
}

function sttVariantsFor(name: string): string[] {
  const n = normalize(name);
  const extra: string[] = [];
  if (n === "noe" || n === "noelia") {
    // STT often hears “lia”, “noea”, “nolia” instead of Noelia/Noe
    extra.push(
      "noe",
      "noelia",
      "lia",
      "noea",
      "noeh",
      "noye",
      "nohe",
      "nolia",
      "nohelia",
      "noeliaa",
    );
  }
  if (n === "mori") extra.push("mori", "mory", "mauri", "nori");
  return extra;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const row = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) row[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost);
      prev = cur;
    }
  }
  return row[b.length];
}

/** True only if the utterance contains the assistant's configured name (fuzzy for STT). */
export function mentionsAssistantName(text: string, config: MoriConfig): boolean {
  const t = normalize(text);
  if (!t) return false;
  const aliases = nameAliases(config);
  if (!aliases.length) return false;
  const aliasRe = aliases.map(escapeRegExp).join("|");
  if (new RegExp(`\\b(?:${aliasRe})\\b`, "i").test(t)) return true;

  // Fuzzy: first few words vs aliases (Whisper often mangles short names)
  const words = t.split(/\s+/).filter(Boolean).slice(0, 5);
  for (const a of aliases) {
    for (const w of words) {
      if (w === a) return true;
      if (a.length <= 3) {
        // "noe" ↔ "nae" OK; "noe" ↔ "no" NOT (different length — avoids "no abras")
        if (w.length === a.length && editDistance(w, a) <= 1) return true;
      } else if (w.length >= 3 && editDistance(w, a) <= 1) {
        return true;
      }
    }
  }
  return false;
}

/** Detect move intent in casual Spanish (incl. parte superior / inferior). */
export function detectMoveDirection(text: string): string | null {
  const lower = normalize(text);

  const hasMoveVerb =
    /muev|desplaz|coloc|pon(?:te)?\b|ve a|vete|pasa(?:te)?|cambia de sitio|lado|sube|baja|subete|bajate|situate|quiero que (?:est|te)|ponme|ponte/.test(
      lower,
    );

  const hasDirection =
    /derecha|izquierd|arriba|abajo|centro|esquina|superior|inferior|parte de arriba|parte alta|parte baja|parte superior|parte inferior|arriba de la|abajo de la|lado derecho|lado izquierdo|\bsube\b|\bbaja\b|\btop\b|\bbottom\b/.test(
      lower,
    );

  if (!hasDirection) return null;

  const loosePlace =
    /(^|\s)(a la|al|a el|en la|en el) (derecha|izquierda|parte|arriba|abajo)/.test(
      lower,
    ) ||
    /parte (superior|inferior|alta|baja)/.test(lower) ||
    /esquina/.test(lower);

  if (!hasMoveVerb && !loosePlace) return null;

  // Corners before edges
  if (
    /arriba.*derech|derech.*arriba|esquina.*(superior|arriba).*derech|top.?right/.test(
      lower,
    )
  ) {
    return "top-right";
  }
  if (
    /arriba.*izquier|izquier.*arriba|esquina.*(superior|arriba).*izquier|top.?left/.test(
      lower,
    )
  ) {
    return "top-left";
  }
  if (/abajo.*derech|derech.*abajo|bottom.?right/.test(lower)) {
    return "bottom-right";
  }
  if (/abajo.*izquier|izquier.*abajo|bottom.?left/.test(lower)) {
    return "bottom-left";
  }

  if (/lado derecho|parte derecha|extremo derecho/.test(lower)) return "right-edge";
  if (/lado izquierdo|parte izquierda|extremo izquierdo/.test(lower)) {
    return "left-edge";
  }

  // Top / bottom of screen (before generic izquierda/derecha)
  if (
    /parte superior|parte de arriba|parte alta|arriba de la pantalla|arriba del todo|superior de la pantalla|en lo alto|\btop\b/.test(
      lower,
    ) ||
    (/\barriba\b/.test(lower) && !/derech|izquier/.test(lower))
  ) {
    return "up";
  }

  if (
    /parte inferior|parte de abajo|parte baja|abajo de la pantalla|abajo del todo|inferior de la pantalla|\bbottom\b/.test(
      lower,
    ) ||
    (/\babajo\b/.test(lower) && !/derech|izquier/.test(lower))
  ) {
    return "down";
  }

  if (/esquina/.test(lower)) return "top-right";
  if (/centro/.test(lower)) return "center";
  if (/\bsube(?:te)?\b/.test(lower)) return "up";
  if (/\bbaja(?:te)?\b/.test(lower)) return "down";
  if (/derecha/.test(lower)) return "right-edge";
  if (/izquierd/.test(lower)) return "left-edge";
  return null;
}

/** Etiqueta hablada para mover la isla. */
export function describeMoveDirection(direction: string): string {
  const d = direction.toLowerCase();
  if (d.includes("right") || d === "derecha") return "a la derecha";
  if (d.includes("left") || d === "izquierda") return "a la izquierda";
  if (d === "up" || d === "arriba" || d.includes("top")) return "arriba";
  if (d === "down" || d === "abajo" || d.includes("bottom")) return "abajo";
  if (d.includes("center") || d === "centro") return "al centro";
  return "donde pediste";
}

/** Detect open/focus app or website: "abre telegram", "activa discord", "abre youtube" */
export function detectOpenCommand(text: string): VoiceCommand | null {
  const lower = normalize(text);
  if (/(ajustes|configuraci|ventana principal)/.test(lower)) return null;

  const app = detectAppControl(lower);
  if (app) {
    return { type: "open", target: app.app, label: app.label };
  }

  if (!/\b(abre|abrir|abrete|abrelo|abreme|open|trae|lanza)\b/.test(lower)) {
    return null;
  }

  if (/\b(navegador|browser|internet)\b/.test(lower)) {
    return { type: "open", target: "browser", label: "el navegador" };
  }

  const sites: Array<[RegExp, string, string]> = [
    [/\byoutube\b/, "https://www.youtube.com", "YouTube"],
    [/\bgoogle\b/, "https://www.google.com", "Google"],
    [/\bgithub\b/, "https://github.com", "GitHub"],
    [/\bgmail\b/, "https://mail.google.com", "Gmail"],
    [/\bchatgpt\b/, "https://chatgpt.com", "ChatGPT"],
    [/\b(twitter|equis)\b/, "https://x.com", "X"],
    [/\blinkedin\b/, "https://www.linkedin.com", "LinkedIn"],
    [/\binstagram\b/, "https://www.instagram.com", "Instagram"],
    [/\b(el\s+pais|elpais)\b/, "https://elpais.com", "El País"],
    [/\bnetflix\b/, "https://www.netflix.com", "Netflix"],
  ];
  for (const [re, url, label] of sites) {
    if (re.test(lower)) {
      return { type: "open", target: url, label };
    }
  }

  return null;
}

const ACTIVATE_WORDS =
  /\b(activa(?:te|r|rme|rte|nos)?|activate|reactiv[ae](?:r|te)?|despierta(?:te)?|wake\s*up)\b/;

/**
 * Sleep only on clear intent — NOT bare "apaga/duerme/calla" in any sentence
 * (that was putting her to sleep mid-chat and speaking a wake reminder).
 */
export function isDeactivateCommand(text: string, config: MoriConfig): boolean {
  const lower = normalize(text);
  if (!lower || lower.length > 64) return false;
  const aliasRe = nameAliases(config).map(escapeRegExp).join("|");

  // Bare sleep verbs only (whole utterance) — never mid-sentence “cállate…”
  if (
    /^(desactiva(?:te|rme|rte|r)?|desactivate|desativate|deactivate|apagate|duermete|standby|a\s+dormir|vete\s+a\s+dormir|modo\s+sue[nñ]o)$/.test(
      lower,
    )
  ) {
    return true;
  }

  if (aliasRe) {
    // "{name} desactiva/duerme/…"
    if (
      new RegExp(
        `^(?:${aliasRe})\\s+(?:desactiva(?:te|rme|rte|r)?|apagate|callate|duerme(?:te)?|standby|adios|hasta\\s+luego)$`,
        "i",
      ).test(lower)
    ) {
      return true;
    }
    // "desactiva/duerme/adiós {name}"
    if (
      new RegExp(
        `^(?:desactiva(?:te|rme|rte|r)?|apagate|callate|duerme(?:te)?|adios|hasta\\s+luego)\\s+(?:${aliasRe})$`,
        "i",
      ).test(lower)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Strict wake while sleeping — ignores ambient chat / STT noise.
 * Does NOT wake on bare name alone (that was auto-activating).
 */
export function isSleepWakeCommand(text: string, config: MoriConfig): boolean {
  const lower = normalize(text);
  if (!lower || lower.length > 48) return false;
  const aliasRe = nameAliases(config).map(escapeRegExp).join("|");
  if (!aliasRe) return false;

  // "{name} activa/despierta" · "activa {name}"
  if (
    new RegExp(
      `^(?:${aliasRe})\\s+(?:activa(?:te|r|rme|rte|nos)?|despierta(?:te)?|activate|wake\\s*up)$`,
      "i",
    ).test(lower)
  ) {
    return true;
  }
  if (
    new RegExp(
      `^(?:activa(?:te|r|rme|rte|nos)?|despierta(?:te)?|activate)\\s+(?:${aliasRe})$`,
      "i",
    ).test(lower)
  ) {
    return true;
  }
  // "hola/oye {name}"
  if (new RegExp(`^(?:hola|hey|oye|eh)\\s+(?:${aliasRe})$`, "i").test(lower)) {
    return true;
  }
  // Bare wake verb only (short)
  if (
    /^(activa(?:te|rme|rte|nos)?|despierta(?:te)?|activate|wake\s*up)$/.test(
      lower,
    )
  ) {
    return true;
  }
  return false;
}

/** Detect activate / deactivate / rename / move from spoken text. */
export function parseVoiceCommand(text: string, config: MoriConfig): VoiceCommand {
  const lower = normalize(text);
  const name = normalize(assistantName(config));
  const aliases = nameAliases(config);
  const aliasRe = aliases.map(escapeRegExp).join("|");

  // Location before "activa…" so “activa ubicación” ≠ wake
  const loc = detectLocationCommand(text);
  if (loc) {
    return { type: "location", action: loc.type };
  }

  const shellCmd = detectShellCommand(text);
  if (shellCmd) {
    return { type: "shell", command: shellCmd };
  }

  // Screen → Notes/Telegram before generic “escribe …”
  const screenCopy = detectScreenCopy(text);
  if (screenCopy) {
    return { type: "screen_copy", cmd: screenCopy };
  }

  // Create reminder / note before type-into (avoid LLM fallthrough)
  const work = detectWorkCreate(text);
  if (work?.kind === "reminder") {
    return { type: "create_reminder", title: work.title };
  }
  if (work?.kind === "note") {
    return {
      type: "type_in_app",
      target: "Notes",
      label: "Notas",
      text: work.text,
      newDocument: true,
      pressEnter: false,
    };
  }

  // Type into app before open/search — “escribe hola en telegram”
  const typeInto = detectTypeIntoApp(text);
  if (typeInto) {
    return {
      type: "type_in_app",
      target: typeInto.app,
      label: typeInto.label,
      text: typeInto.text,
      newDocument: typeInto.newDocument,
      pressEnter: typeInto.pressEnter,
    };
  }

  // Web search before open/quit — “abre Safari y busca en Google X”
  const search = detectWebSearch(text);
  if (search) {
    return {
      type: "web_search",
      url: search.url,
      browser: search.browser,
      query: search.query,
      label: search.label,
    };
  }

  // Quit named app BEFORE generic desktop “cierra la app”
  const quit = detectQuitApp(text);
  if (quit) {
    return { type: "quit", target: quit.app, label: quit.label };
  }

  const desk = detectDesktopCommand(text);
  if (desk) {
    return {
      type: "desktop",
      action: desk.action,
      label: desk.label,
      confirm: desk.confirm,
    };
  }

  // After desktop (“duerme el mac”) so sleep-Mac ≠ sleep-assistant
  if (isDeactivateCommand(lower, config)) {
    return { type: "deactivate" };
  }

  const openCmd = detectOpenCommand(text);
  if (openCmd) return openCmd;

  // Wake only on short / addressed activate — not “si se activa el modo…”
  if (
    isSleepWakeCommand(lower, config) ||
    (/^(activa(?:te|rme|rte|nos)?|despierta(?:te)?|activate|wake\s*up)$/.test(
      lower,
    ) &&
      !/\bubicacion\b/.test(lower))
  ) {
    return { type: "activate" };
  }
  if (
    ACTIVATE_WORDS.test(lower) &&
    !/\bubicacion\b/.test(lower) &&
    aliasRe &&
    new RegExp(`\\b(?:${aliasRe})\\b`, "i").test(lower) &&
    lower.split(/\s+/).length <= 5
  ) {
    return { type: "activate" };
  }

  // Greeting + name wakes — bare name alone does NOT (avoids STT auto-wake)
  if (new RegExp(`^(?:hola|hey|oye|eh)\\s+(?:${aliasRe})\\s*$`, "i").test(lower)) {
    return { type: "activate" };
  }

  const moveDir = detectMoveDirection(text);
  if (moveDir) {
    return { type: "move", direction: moveDir };
  }

  if (
    /(abre|abrir)\s+(ajustes|configuraci[oó]n|ventana|panel)/i.test(lower) ||
    /\b(modo\s+extendido|ventana\s+principal|muestra\s+ajustes|abre\s+la\s+ventana)\b/i.test(
      lower,
    )
  ) {
    return { type: "settings" };
  }

  const rename =
    lower.match(
      /(?:te llamas|tu nombre es|cambi(?:a|ate)?(?:\s+el)?\s+nombre(?:\s+a)?|llamate)\s+([a-z]{2,20})/i,
    ) ||
    lower.match(new RegExp(`(?:${aliasRe})\\s*,?\\s*tu nombre es\\s+([a-z]{2,20})`, "i"));
  if (rename?.[1]) {
    const next = rename[1].replace(/[.,!?]+$/, "");
    if (next && next !== name) {
      return { type: "rename", name: capitalize(next) };
    }
  }

  return { type: "none" };
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

export function stripAssistantName(text: string, config: MoriConfig): string {
  const aliases = nameAliases(config).map(escapeRegExp).join("|");
  if (!aliases) return text.trim();
  const cleaned = text
    .replace(
      new RegExp(
        `^\\s*(?:hola|hey|oye|eh|a+|buenas)?\\s*(?:${aliases})\\s*[,:]?\\s*`,
        "i",
      ),
      "",
    )
    .replace(new RegExp(`\\b(?:${aliases})\\b[,:]?\\s*`, "i"), "")
    .trim();
  return cleaned || text.trim();
}
