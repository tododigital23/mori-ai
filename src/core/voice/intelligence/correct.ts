import type { MoriConfig } from "../../types";
import {
  applyLexicon,
  lexiconPromptHint,
  mergeLexicon,
  type LexiconEntry,
} from "./dictionary";

export type CorrectionResult = {
  text: string;
  raw: string;
  fixes: Array<{ from: string; to: string; score: number }>;
  usedLlm: boolean;
};

export function buildLexicon(config: MoriConfig): LexiconEntry[] {
  return mergeLexicon(config.voiceLexicon, config.voiceDictionary);
}

/** Fast local correction via personal dictionary. */
export function correctWithDictionary(
  raw: string,
  config: MoriConfig,
): CorrectionResult {
  const lexicon = buildLexicon(config);
  const { text, fixes } = applyLexicon(raw, lexicon);
  return { text, raw, fixes, usedLlm: false };
}

/**
 * Optional LLM polish for context-aware STT repair (Emby vs Envi, etc.).
 * Skips if no API key or text is already clean / short.
 */
export async function polishTranscriptWithLlm(
  text: string,
  config: MoriConfig,
  recentContext: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!config.apiKey?.trim()) return text;
  if (text.trim().split(/\s+/).length < 3) return text;

  const lexicon = buildLexicon(config);
  const hint = lexiconPromptHint(lexicon);

  try {
    const { getAiProvider } = await import("../../ai/provider");
    const result = await getAiProvider().chat(config, {
      task: "brain_fast",
      maxTokens: 120,
      signal,
      messages: [
        {
          role: "system",
          content: `Corriges transcripciones de voz del usuario.
Reglas:
- Devuelve SOLO el texto corregido, sin comillas ni explicación.
- Corrige nombres propios y términos técnicos usando el diccionario.
- Conserva el idioma mezclado (ES/EN) y el sentido.
- No inventes contenido nuevo.
${hint}
Contexto reciente: ${recentContext || "(ninguno)"}`,
        },
        { role: "user", content: text },
      ],
    });
    const out = result.text.trim();
    if (!out || out.length > text.length * 2.2) return text;
    // Re-apply lexicon after LLM
    return applyLexicon(out, lexicon).text;
  } catch {
    return text;
  }
}
