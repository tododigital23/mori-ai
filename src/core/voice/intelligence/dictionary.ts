/** Personal lexicon: canonical terms + common STT mishearings. */

export type LexiconEntry = {
  term: string;
  /** Spoken / mistyped forms that should map to `term`. */
  aliases: string[];
};

/** Seed dictionary — Jean Carlos / Web-Adapte stack. */
export const DEFAULT_LEXICON: LexiconEntry[] = [
  { term: "Web-Adapte", aliases: ["web adapte", "web adapter", "webadapte", "web-adapter", "web adapt"] },
  { term: "Mori", aliases: ["mori", "mory", "morri"] },
  { term: "Noelia", aliases: ["noelia", "noe", "noeli"] },
  { term: "Cursor", aliases: ["cursor", "curser", "córsor"] },
  { term: "NetPlayer", aliases: ["net player", "netplayer", "net play er"] },
  { term: "Emby", aliases: ["emby", "envi", "envy", "mb", "em bi", "empi"] },
  { term: "CyberSprint", aliases: ["cyber sprint", "cybersprint", "ciber sprint"] },
  { term: "P2P", aliases: ["p2p", "p 2 p", "peer to peer"] },
  { term: "Docker", aliases: ["docker", "dokker", "docer"] },
  { term: "VPS", aliases: ["vps", "v p s", "ve pe ese"] },
  { term: "MySQL", aliases: ["mysql", "my sql", "mai sequel", "my sequel"] },
  { term: "PostgreSQL", aliases: ["postgresql", "postgres", "postgre sql", "postgress"] },
  { term: "Flutter", aliases: ["flutter", "fluter", "flatter"] },
  { term: "Bootstrap", aliases: ["bootstrap", "boot strap", "buststrap"] },
  { term: "SaaS", aliases: ["saas", "sas", "s a a s"] },
  { term: "reseller", aliases: ["reseller", "reseler", "re seller", "reseleer"] },
  { term: "resellers", aliases: ["resellers", "reselers", "re sellers"] },
  {
    term: "Telegram",
    aliases: [
      "telegram",
      "telegran",
      "telegra",
      "telegraf",
      "telefonos",
      "teléfonos",
      "telefono",
      "teléfono",
    ],
  },
  { term: "Tauri", aliases: ["tauri", "taury", "tori"] },
  { term: "Whisper", aliases: ["whisper", "wisper"] },
  { term: "OpenAI", aliases: ["openai", "open ai", "open a i"] },
];

export function mergeLexicon(
  custom: LexiconEntry[] | undefined,
  extraTerms: string[] | undefined,
): LexiconEntry[] {
  const map = new Map<string, LexiconEntry>();
  for (const e of DEFAULT_LEXICON) {
    map.set(normalizeKey(e.term), { term: e.term, aliases: [...e.aliases] });
  }
  for (const e of custom || []) {
    const key = normalizeKey(e.term);
    const prev = map.get(key);
    if (prev) {
      prev.aliases = unique([...prev.aliases, ...e.aliases]);
    } else {
      map.set(key, { term: e.term, aliases: [...e.aliases] });
    }
  }
  for (const raw of extraTerms || []) {
    const term = raw.trim();
    if (!term) continue;
    const key = normalizeKey(term);
    if (!map.has(key)) {
      map.set(key, { term, aliases: [term.toLowerCase()] });
    }
  }
  return [...map.values()];
}

export function lexiconPromptHint(entries: LexiconEntry[]): string {
  const terms = entries.map((e) => e.term).slice(0, 80);
  return `Vocabulario del usuario (respeta mayúsculas y guiones): ${terms.join(", ")}.`;
}

function normalizeKey(s: string) {
  return s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

function unique(arr: string[]) {
  return [...new Set(arr.map((a) => a.trim()).filter(Boolean))];
}

/** Levenshtein distance for short tokens. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const row = new Array(b.length + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return row[b.length];
}

export function similarity(a: string, b: string): number {
  const na = normalizeKey(a);
  const nb = normalizeKey(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    return Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
  }
  const d = editDistance(na, nb);
  const maxLen = Math.max(na.length, nb.length);
  return 1 - d / maxLen;
}

/**
 * Replace near-miss tokens / phrases with lexicon terms.
 * Returns corrected text + list of substitutions made.
 */
export function applyLexicon(
  text: string,
  lexicon: LexiconEntry[],
  minScore = 0.78,
): { text: string; fixes: Array<{ from: string; to: string; score: number }> } {
  let out = text;
  const fixes: Array<{ from: string; to: string; score: number }> = [];

  // Longer aliases first (multi-word)
  const candidates: Array<{ alias: string; term: string }> = [];
  for (const e of lexicon) {
    candidates.push({ alias: e.term, term: e.term });
    for (const a of e.aliases) candidates.push({ alias: a, term: e.term });
  }
  candidates.sort((a, b) => b.alias.length - a.alias.length);

  for (const { alias, term } of candidates) {
    const re = new RegExp(`\\b${escapeRegExp(alias)}\\b`, "gi");
    if (re.test(out)) {
      out = out.replace(re, term);
      if (normalizeKey(alias) !== normalizeKey(term)) {
        fixes.push({ from: alias, to: term, score: 1 });
      }
    }
  }

  // Fuzzy single-token pass for leftovers
  const tokens = out.split(/(\s+|[,.!?;:¡¿"()]+)/);
  const next = tokens.map((tok) => {
    if (!/^[\p{L}\p{N}][\p{L}\p{N}_.-]{1,40}$/u.test(tok)) return tok;
    let best: { term: string; score: number } | null = null;
    for (const e of lexicon) {
      const forms = [e.term, ...e.aliases];
      for (const f of forms) {
        if (f.includes(" ")) continue;
        const score = similarity(tok, f);
        if (score >= minScore && (!best || score > best.score)) {
          best = { term: e.term, score };
        }
      }
    }
    if (best && normalizeKey(tok) !== normalizeKey(best.term)) {
      // Preserve plural-ish endings lightly
      let replacement = best.term;
      if (/s$/i.test(tok) && !/s$/i.test(replacement) && similarity(tok, `${replacement}s`) > best.score) {
        replacement = `${replacement}s`;
      }
      fixes.push({ from: tok, to: replacement, score: best.score });
      return replacement;
    }
    return tok;
  });

  out = next.join("");
  return { text: out.replace(/\s+/g, " ").trim(), fixes };
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
