/**
 * Create Notes / Reminders by voice — high-confidence work actions.
 */

export type WorkCreateCommand =
  | { kind: "note"; text: string }
  | { kind: "reminder"; title: string };

function normalize(text: string) {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[¿?¡!"""''«»]/g, " ")
    .replace(/[.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * “crea un recordatorio comprar leche”, “recuerdame llamar a mamá”,
 * “crea una nota reunión mañana”.
 */
export function detectWorkCreate(text: string): WorkCreateCommand | null {
  const lower = normalize(text);

  // Reminders first (more specific)
  const rem =
    lower.match(
      /\b(?:crea(?:r)?|anade|añade|pon(?:me)?|haz(?:me)?)\s+(?:un\s+)?recordatorio\s*(?:de|para|:)?\s*(.+)$/,
    ) ||
    lower.match(/\brecuerdame\s+(.+)$/) ||
    lower.match(/\b(?:anota|apunta)\s+(?:en\s+)?recordatorios?\s+(.+)$/) ||
    lower.match(/\brecordatorio\s*:\s*(.+)$/);

  if (rem?.[1]) {
    const title = cleanTitle(rem[1]);
    if (title.length >= 1) return { kind: "reminder", title };
    return { kind: "reminder", title: "" };
  }

  if (
    /\b(?:crea(?:r)?|anade|añade)\s+(?:un\s+)?recordatorio\b/.test(lower) &&
    !/\bnota\b/.test(lower)
  ) {
    return { kind: "reminder", title: "" };
  }

  const note =
    lower.match(
      /\b(?:crea(?:r)?|anade|añade|haz(?:me)?)\s+(?:una\s+)?nota(?:\s+nueva)?\s*(?:de|con|:)?\s*(.*)$/,
    ) || lower.match(/\bnota\s+nueva\s*(?:de|con|:)?\s*(.*)$/);

  if (note && /\b(nota|notes)\b/.test(lower)) {
    return { kind: "note", text: cleanTitle(note[1] || "") };
  }

  return null;
}

function cleanTitle(raw: string): string {
  return raw
    .replace(
      /\b(por favor|please|ahora|ya|noe|mori|noelia|en\s+recordatorios?|en\s+notas)\b/gi,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
}
