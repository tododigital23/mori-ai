import type { MoriConfig } from "../../types";
import { nameAliases } from "../../commands/voiceCommands";

export type ConversationIntent =
  | "cancel"
  | "hold"
  | "continue"
  | "confirm_yes"
  | "confirm_no"
  | "addressed"
  | "ambient"
  | "unknown";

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

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Natural cancel / hold / continue — no rigid command syntax. */
export function detectConversationIntent(text: string): ConversationIntent {
  const t = normalize(text);
  if (!t) return "unknown";

  if (
    /^(si|sí|yes|vale|ok|okay|correcto|exacto|eso|afirmativo|hazlo|adelante)\b/.test(t) ||
    /^(si|sí|yes|vale|ok)\s*$/.test(t)
  ) {
    return "confirm_yes";
  }
  if (
    /^(no|nop|nah|negativo|mejor no|para nada)\b/.test(t) ||
    /^(no)\s*$/.test(t)
  ) {
    return "confirm_no";
  }

  if (
    /\b(olvidalo|olvidalo|olvidate|cancel[ae]|cancela eso|no hagas nada|dejalo|dejalo estar|no lo hagas|anula|echa para atras)\b/.test(
      t,
    ) ||
    /^(olvidalo|cancel[ae]|dejalo|para|stop)\s*$/.test(t)
  ) {
    return "cancel";
  }

  if (
    /\b(espera|esperate|un momento|un segundo|hold on|para un momento|aguarda)\b/.test(t) &&
    t.split(/\s+/).length <= 6
  ) {
    return "hold";
  }

  if (
    /\b(continua|continuar|sigue|seguir|dale|continua eso|sigue con eso|procede)\b/.test(t) &&
    t.split(/\s+/).length <= 8
  ) {
    return "continue";
  }

  // Standalone "para" / "stop" as stop — not "para Emby"
  if (/^(para|stop|basta|callate)\s*$/.test(t)) {
    return "cancel";
  }

  return "unknown";
}

/**
 * Heuristic: is the user talking TO the assistant vs someone else in the room?
 * When active + continuous, accept clear tasks; require name for very short / vague chatter.
 */
export function isAddressedToAssistant(
  text: string,
  config: MoriConfig,
  opts: { assistantActive: boolean; pendingConfirm: boolean },
): boolean {
  if (opts.pendingConfirm) return true;
  if (!opts.assistantActive) {
    // Wake path handled elsewhere; only name / activate words matter
    return false;
  }

  const t = normalize(text);
  const aliases = nameAliases(config);
  const aliasRe = aliases.map(escapeRegExp).join("|");
  if (new RegExp(`\\b(?:${aliasRe})\\b`, "i").test(t)) return true;

  // Clear task verbs → addressed
  if (
    /\b(abre|abrir|activa|trae|lanza|muestra|dime|cuanto|que tiempo|clima|hora|fecha|escribe|dicta|muev|olvid[ae]|recuerd|busca|hazme|crea|monta|configura|sube|baja|ponte)\b/.test(
      t,
    )
  ) {
    return true;
  }

  // Questions usually for the assistant when she's active
  if (/[?]/.test(text) || /\b(que|como|cuando|donde|quien|por que|puedes|me puedes)\b/.test(t)) {
    return true;
  }

  // Short filler / side talk without task → ignore
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length <= 2 && !/\b(si|no|vale|ok|continúa|continua|sigue|espera|para)\b/.test(t)) {
    return false;
  }

  // Longer utterances while active → treat as conversation
  return words.length >= 3;
}
