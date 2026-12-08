import type { MoriConfig } from "../../types";
import { mentionsAssistantName } from "../../commands/voiceCommands";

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

  // “escribe espera” / “abre …” / “dime el tiempo” are NOT hold
  if (
    /\b(espera|esperate|un momento|un segundo|hold on|para un momento|aguarda)\b/.test(t) &&
    t.split(/\s+/).length <= 6 &&
    !/\b(escribe|escribir|abre|abrir|dime|di|clima|tiempo|pega|manda|busca)\b/.test(t)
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
 * Strict wake: only the configured name addresses her.
 * Exception: mid-confirm (sí/no) after she already asked.
 */
export function isAddressedToAssistant(
  text: string,
  config: MoriConfig,
  opts: { assistantActive: boolean; pendingConfirm: boolean },
): boolean {
  if (opts.pendingConfirm) return true;
  return mentionsAssistantName(text, config);
}
