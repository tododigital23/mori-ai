import type { MoriConfig } from "../../types";
import {
  estimateConfidence,
  needsClarification,
  type ConfidenceResult,
} from "./confidence";
import { correctWithDictionary, polishTranscriptWithLlm } from "./correct";
import { buildLexicon } from "./correct";
import {
  detectConversationIntent,
  isAddressedToAssistant,
  type ConversationIntent,
} from "./intent";

export type VoiceUnderstanding = {
  raw: string;
  text: string;
  intent: ConversationIntent;
  addressed: boolean;
  confidence: ConfidenceResult;
  clarify: boolean;
  clarifyQuestion: string | null;
  fixes: Array<{ from: string; to: string; score: number }>;
};

export type UnderstandOptions = {
  assistantActive: boolean;
  pendingConfirm: boolean;
  /** Recent chat lines for LLM polish */
  recentContext?: string;
  /** Important action expected (open app, delete, etc.) — stricter confirm */
  importantActionHint?: boolean;
  /** Use LLM polish (slightly slower, better for technical phrases) */
  useLlmPolish?: boolean;
  signal?: AbortSignal;
};

/**
 * Full STT post-processing: dictionary → optional LLM → intent → confidence.
 */
export async function understandVoice(
  rawTranscript: string,
  config: MoriConfig,
  opts: UnderstandOptions,
): Promise<VoiceUnderstanding> {
  const raw = rawTranscript.trim();
  let corrected = correctWithDictionary(raw, config);

  // LLM polish only when dictionary already found near-misses (avoids +300–800ms every turn)
  const shouldPolish =
    opts.useLlmPolish === true &&
    Boolean(config.apiKey) &&
    corrected.fixes.some((f) => f.score < 0.98);

  if (shouldPolish) {
    const polished = await polishTranscriptWithLlm(
      corrected.text,
      config,
      opts.recentContext || "",
      opts.signal,
    );
    if (polished && polished !== corrected.text) {
      const again = correctWithDictionary(polished, config);
      corrected = {
        ...again,
        raw,
        usedLlm: true,
        fixes: [...corrected.fixes, ...again.fixes],
      };
    }
  }

  const lexicon = buildLexicon(config);
  const confidence = estimateConfidence(
    raw,
    corrected.text,
    corrected.fixes,
    lexicon,
  );
  const intent = detectConversationIntent(corrected.text);
  const addressed = isAddressedToAssistant(corrected.text, config, {
    assistantActive: opts.assistantActive,
    pendingConfirm: opts.pendingConfirm,
  });

  const threshold = config.voiceConfirmThreshold ?? 0.9;
  const important =
    opts.importantActionHint ||
    /\b(abre|abrir|borra|elimina|olvida|envia|pagar|borra|apaga|desinstala|rm |sudo)\b/i.test(
      corrected.text,
    );

  const clarify =
    intent === "unknown" &&
    addressed &&
    needsClarification(confidence, threshold, important);

  let clarifyQuestion: string | null = null;
  if (clarify && confidence.uncertainTerms.length) {
    const term = confidence.uncertainTerms[0];
    const alt = guessAlt(term, raw);
    clarifyQuestion = alt
      ? `¿Has dicho “${term}” o “${alt}”?`
      : `¿Has dicho “${term}”? No estoy segura al 100%.`;
  } else if (clarify) {
    clarifyQuestion = `¿He entendido bien: “${corrected.text}”?`;
  }

  return {
    raw,
    text: corrected.text,
    intent,
    addressed,
    confidence,
    clarify,
    clarifyQuestion,
    fixes: corrected.fixes,
  };
}

function guessAlt(term: string, raw: string): string | null {
  // Pick a raw token similar to term for the clarification prompt
  const tokens = raw.split(/\s+/);
  const t = term.toLowerCase();
  for (const tok of tokens) {
    const clean = tok.replace(/[^\p{L}\p{N}.-]/gu, "");
    if (!clean) continue;
    if (clean.toLowerCase() !== t && clean.length >= 3) {
      // Prefer tokens that look like mishearings of the term
      if (Math.abs(clean.length - term.length) <= 3) return clean;
    }
  }
  return null;
}
