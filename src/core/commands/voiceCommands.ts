import type { MoriConfig } from "../types";
import { detectAppControl, detectQuitApp } from "./apps";
import { detectDesktopCommand, detectLocationCommand } from "./desktopControl";
import { detectWebSearch } from "./webSearch";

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
  /** Open browser + search (Google/YouTube/…) */
  | {
      type: "web_search";
      url: string;
      browser: string;
      query: string;
      label: string;
    }
  | { type: "desktop"; action: string; label: string; confirm?: boolean }
  | { type: "location"; action: "where" | "enable" | "disable" | "permissions" }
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
    .trim();
}

/** Full name + short forms ("Noelia" → noe, noelia). */
export function nameAliases(config: MoriConfig): string[] {
  const full = normalize(assistantName(config));
  const out = new Set<string>();
  if (full) out.add(full);
  const first = full.split(/\s+/)[0] || full;
  if (first) out.add(first);
  if (first.length >= 4) out.add(first.slice(0, 3)); // noe ← noelia
  out.add("noe");
  out.add("mori");
  return [...out].filter((a) => a.length >= 2);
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

/** Human label for move replies. */
export function describeMoveDirection(direction: string): string {
  const d = direction.toLowerCase();
  if (d.includes("right") || d === "derecha") return "a la derecha";
  if (d.includes("left") || d === "izquierda") return "a la izquierda";
  if (d === "up" || d === "arriba" || d.includes("top")) return "arriba, en la parte superior";
  if (d === "down" || d === "abajo" || d.includes("bottom")) {
    return "abajo, en la parte inferior";
  }
  if (d.includes("center") || d === "centro") return "en el centro";
  return "donde me pediste";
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
    [/\btwitter\b/, "https://x.com", "X"],
  ];
  for (const [re, url, label] of sites) {
    if (re.test(lower)) {
      return { type: "open", target: url, label };
    }
  }

  return null;
}

const DEACTIVATE_WORDS =
  /\b(desactiva(?:te|r|rme|rte)?|desactivate|desativate|deactivate|apagate|apaga(?:te|r)?|calla(?:te)?|duerme(?:te)?|adios|hasta luego|standby)\b/;
const ACTIVATE_WORDS =
  /\b(activa(?:te|r|rme|rte|nos)?|activate|reactiv[ae](?:r|te)?|despierta(?:te)?|wake\s*up|enciende(?:te)?|vuelve)\b/;

/** Detect activate / deactivate / rename / move from spoken text. */
export function parseVoiceCommand(text: string, config: MoriConfig): VoiceCommand {
  const lower = normalize(text);
  const name = normalize(assistantName(config));
  const aliases = nameAliases(config);
  const aliasRe = aliases.map(escapeRegExp).join("|");

  if (DEACTIVATE_WORDS.test(lower)) {
    return { type: "deactivate" };
  }

  // Location before "activa…" so “activa ubicación” ≠ wake
  const loc = detectLocationCommand(text);
  if (loc) {
    return { type: "location", action: loc.type };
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

  const openCmd = detectOpenCommand(text);
  if (openCmd) return openCmd;

  // Don't wake on “activa ubicación” (already handled) or app control
  if (ACTIVATE_WORDS.test(lower) && !/\bubicacion\b/.test(lower)) {
    return { type: "activate" };
  }

  if (
    new RegExp(`^(?:hola|hey|oye|eh)\\s+(?:${aliasRe})\\s*$`, "i").test(lower) ||
    new RegExp(`^(?:${aliasRe})\\s*$`, "i").test(lower)
  ) {
    return { type: "activate" };
  }

  if (new RegExp(`^(?:adios|hasta luego)\\s+(?:${aliasRe})\\s*$`, "i").test(lower)) {
    return { type: "deactivate" };
  }

  const moveDir = detectMoveDirection(text);
  if (moveDir) {
    return { type: "move", direction: moveDir };
  }

  if (/(abre|abrir)\s+(ajustes|configuraci[oó]n|ventana)/i.test(lower)) {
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
  const name = escapeRegExp(assistantName(config));
  return (
    text
      .replace(new RegExp(`^\\s*(hola|hey|oye)?\\s*${name}\\s*[,:]?\\s*`, "i"), "")
      .trim() || text.trim()
  );
}
