import { updateConfig } from "../../config/store";
import type { MoriConfig } from "../../types";
import type { LexiconEntry } from "./dictionary";

const PROPER_RE =
  /\b([A-ZÁÉÍÓÚÑ][\p{L}\p{N}]{2,}(?:[-][A-ZÁÉÍÓÚÑ]?[\p{L}\p{N}]+)?)\b/gu;

const SKIP = new Set(
  [
    "yo",
    "tu",
    "el",
    "la",
    "los",
    "las",
    "un",
    "una",
    "para",
    "con",
    "por",
    "que",
    "como",
    "cuando",
    "donde",
    "hola",
    "vale",
    "okay",
    "mori",
    "noe",
    "noelia",
  ].map((s) => s.toLowerCase()),
);

/**
 * Learn capitalized / hyphenated project terms from successful utterances.
 * Persists into voiceDictionary (simple string list).
 */
export async function learnTermsFromUtterance(
  text: string,
  config: MoriConfig,
): Promise<MoriConfig | null> {
  const found = new Set<string>();
  let m: RegExpExecArray | null;
  const re = new RegExp(PROPER_RE.source, PROPER_RE.flags);
  while ((m = re.exec(text)) !== null) {
    const term = m[1];
    if (!term || SKIP.has(term.toLowerCase())) continue;
    if (term.length < 3 || term.length > 40) continue;
    found.add(term);
  }

  // Also learn explicit "se dice X" / "se llama X"
  const named = text.match(
    /\b(?:se (?:dice|llama)|proyecto|cliente|servidor)\s+["']?([A-Za-zÁÉÍÓÚÑ][\w.-]{2,40})/i,
  );
  if (named?.[1]) found.add(named[1]);

  if (!found.size) return null;

  const existing = new Set(
    (config.voiceDictionary || []).map((t) => t.toLowerCase()),
  );
  const lexiconTerms = new Set(
    (config.voiceLexicon || []).map((e) => e.term.toLowerCase()),
  );

  const additions: string[] = [];
  for (const term of found) {
    const key = term.toLowerCase();
    if (existing.has(key) || lexiconTerms.has(key)) continue;
    additions.push(term);
  }
  if (!additions.length) return null;

  const nextDict = [...(config.voiceDictionary || []), ...additions].slice(-200);
  return updateConfig({ voiceDictionary: nextDict });
}

/** Add or update a lexicon entry from Settings UI. */
export function parseDictionaryLines(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s.length <= 60);
}

export function entryFromLine(line: string): LexiconEntry {
  // "Emby = envi, envy" or just "Emby"
  const parts = line.split("=").map((s) => s.trim());
  const term = parts[0];
  const aliases =
    parts[1]
      ?.split(/[,|/]+/)
      .map((s) => s.trim())
      .filter(Boolean) || [];
  return { term, aliases: aliases.length ? aliases : [term.toLowerCase()] };
}
