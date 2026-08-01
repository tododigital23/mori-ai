/** “abre Safari y busca en Google besos” → URL + browser */

export type WebSearchTarget = {
  query: string;
  url: string;
  browser: string;
  label: string;
};

function normalize(text: string) {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.,!?;:¡¿:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // STT typos for Google
    .replace(/\b(gogole|gooble|gugle|goole|gogle|googol)\b/g, "google");
}

function detectBrowser(lower: string): string {
  if (/\b(google\s+chrome|chrome)\b/.test(lower)) return "Google Chrome";
  if (/\bfirefox\b/.test(lower)) return "Firefox";
  if (/\b(microsoft\s+)?edge\b/.test(lower)) return "Microsoft Edge";
  if (/\barc\b/.test(lower)) return "Arc";
  if (/\bbrave\b/.test(lower)) return "Brave Browser";
  if (/\bopera\b/.test(lower)) return "Opera";
  if (/\bsafari\b/.test(lower)) return "Safari";
  if (/\b(navegador|browser)\b/.test(lower)) return "Safari";
  return "Safari";
}

function detectEngine(lower: string): "google" | "youtube" | "duckduckgo" | "bing" {
  if (/\byoutube\b/.test(lower)) return "youtube";
  if (/\bduckduckgo\b|\bduck duck go\b/.test(lower)) return "duckduckgo";
  if (/\bbing\b/.test(lower)) return "bing";
  return "google";
}

function buildUrl(engine: string, query: string): string {
  const q = encodeURIComponent(query);
  switch (engine) {
    case "youtube":
      return `https://www.youtube.com/results?search_query=${q}`;
    case "duckduckgo":
      return `https://duckduckgo.com/?q=${q}`;
    case "bing":
      return `https://www.bing.com/search?q=${q}`;
    default:
      return `https://www.google.com/search?q=${q}`;
  }
}

function cleanQuery(raw: string): string {
  return raw
    .replace(
      /\b(por favor|please|ya|ahora|rapido|noe|mori|noelia|gracias)\b/gi,
      "",
    )
    .replace(
      /\b(safari|chrome|firefox|edge|arc|brave|opera|navegador|browser|google chrome|microsoft edge)\b/gi,
      "",
    )
    .replace(/^\s*(en\s+)?(google|youtube|bing|duckduckgo)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Detect web search intents, including open-browser + search combos.
 */
export function detectWebSearch(text: string): WebSearchTarget | null {
  const lower = normalize(text);

  const hasSearchVerb =
    /\b(busca|buscar|buscame|search|googlea|googleame)\b/.test(lower) ||
    /\ben google\b/.test(lower) ||
    /\ben youtube\b/.test(lower);

  if (!hasSearchVerb) return null;

  const browser = detectBrowser(lower);
  const engine = detectEngine(lower);

  const patterns: RegExp[] = [
    /busca(?:r|me)?\s+en\s+google\s+(.+)$/i,
    /busca(?:r|me)?\s+en\s+youtube\s+(.+)$/i,
    /busca(?:r|me)?\s+en\s+bing\s+(.+)$/i,
    /googlea(?:me)?\s+(.+)$/i,
    /busca(?:r|me)?\s+(.+?)\s+en\s+google\b/i,
    /busca(?:r|me)?\s+(.+?)\s+en\s+youtube\b/i,
    /(?:abre|abrir|open|lanza).{0,80}?\bbusca(?:r|me)?(?:\s+en\s+google)?\s+(.+)$/i,
    /busca(?:r|me)?\s+(.+)$/i,
  ];

  let query = "";
  for (const re of patterns) {
    const m = lower.match(re);
    if (m?.[1]) {
      query = cleanQuery(m[1]);
      if (query.length >= 1) break;
    }
  }

  // Strip leftover engine words from query
  query = query
    .replace(/\b(google|youtube|bing|duckduckgo|search)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!query || query.length < 1) return null;
  // Avoid treating "en google" alone as query
  if (/^(en\s+)?(google|youtube|bing)$/i.test(query)) return null;

  const url = buildUrl(engine, query);
  const engineLabel =
    engine === "youtube" ? "YouTube" : engine === "bing" ? "Bing" : engine === "duckduckgo" ? "DuckDuckGo" : "Google";

  return {
    query,
    url,
    browser,
    label: `${engineLabel}: “${query}” en ${browser}`,
  };
}
