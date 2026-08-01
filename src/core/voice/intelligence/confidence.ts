import type { LexiconEntry } from "./dictionary";
import { similarity } from "./dictionary";

export type ConfidenceResult = {
  /** 0–1 estimated recognition confidence */
  score: number;
  reasons: string[];
  /** Terms that look uncertain (near lexicon but not exact) */
  uncertainTerms: string[];
};

/**
 * Heuristic confidence — Whisper API often lacks word-level confidence.
 * We combine length, garbage signals, and near-miss lexicon hits.
 */
export function estimateConfidence(
  raw: string,
  corrected: string,
  fixes: Array<{ from: string; to: string; score: number }>,
  lexicon: LexiconEntry[],
): ConfidenceResult {
  const reasons: string[] = [];
  const uncertainTerms: string[] = [];
  let score = 0.92;

  const trimmed = raw.trim();
  if (trimmed.length < 3) {
    score -= 0.25;
    reasons.push("muy corto");
  }

  // Repeated characters / whisper garbage
  if (/(.)\1{4,}/.test(trimmed) || /^(uh+|um+|eh+|mm+)\s*$/i.test(trimmed)) {
    score -= 0.35;
    reasons.push("posible ruido");
  }

  // Heavy correction → lower confidence until confirmed
  const fuzzyFixes = fixes.filter((f) => f.score < 0.95);
  if (fuzzyFixes.length >= 2) {
    score -= 0.12;
    reasons.push("varias correcciones");
  }
  for (const f of fuzzyFixes) {
    if (f.score < 0.88) {
      uncertainTerms.push(f.to);
      score -= 0.06;
    }
  }

  // Tokens that almost match lexicon but weren't replaced
  for (const tok of corrected.split(/\s+/)) {
    const clean = tok.replace(/[^\p{L}\p{N}.-]/gu, "");
    if (clean.length < 3) continue;
    let best = 0;
    let bestTerm = "";
    for (const e of lexicon) {
      for (const form of [e.term, ...e.aliases]) {
        if (form.includes(" ")) continue;
        const s = similarity(clean, form);
        if (s > best) {
          best = s;
          bestTerm = e.term;
        }
      }
    }
    if (best >= 0.7 && best < 0.9) {
      uncertainTerms.push(bestTerm);
      score -= 0.08;
      reasons.push(`duda: ${clean}≈${bestTerm}`);
    }
  }

  if (raw !== corrected) {
    score = Math.min(score, 0.93);
  }

  return {
    score: Math.max(0.2, Math.min(1, score)),
    reasons,
    uncertainTerms: [...new Set(uncertainTerms)],
  };
}

export function needsClarification(
  confidence: ConfidenceResult,
  threshold: number,
  isImportantAction: boolean,
): boolean {
  if (!isImportantAction) {
    // Soft clarify only when very unsure on named terms
    return confidence.score < threshold - 0.1 && confidence.uncertainTerms.length > 0;
  }
  return confidence.score < threshold || confidence.uncertainTerms.length >= 2;
}
