import { APP_CATALOG } from "./apps";

export type TypeIntoAppCommand = {
  app: string;
  label: string;
  /** Exact text to type — preserve what the user said */
  text: string;
  newDocument: boolean;
  /** Telegram / Messages: send with Enter after typing */
  pressEnter: boolean;
  fromClipboard?: boolean;
};

function fold(text: string) {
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

function findApp(lower: string): { app: string; label: string } | null {
  for (const row of APP_CATALOG) {
    if (row.match.test(lower)) {
      return { app: row.app, label: row.label };
    }
  }
  return null;
}

const WRITE_RE =
  /\b(escribe|escribir|escribeme|dicta|dictame|pon(?:me)?|manda|envia|enviar|pega|pegar)\b/i;

const WRITE_WORD =
  "(?:escribe|escribir|escribeme|dicta|dictame|pon(?:me)?|manda|env[ií]a|enviar|pega|pegar)";

const DEST =
  "(?:el\\s+)?(?:chat(?:\\s+de)?|telegram|whatsapp|notas|notes|discord|mensajes|recordatorios|reminders)";

/** Whole-utterance meta-complaints about the bot — not message content. */
const COMPLAINT_ONLY =
  /^(de\s+momento(\s+nada)?|todavia(\s+nada)?|todavía(\s+nada)?|aun\s+nada|aún\s+nada|nada|no\s+hace\s+nada|no\s+escribe|no\s+funciona|sigue\s+sin)$/i;

const CLIPBOARD_BODY =
  /^(esto|eso|lo|el texto|lo del portapapeles|del portapapeles|portapapeles|clipboard|lo seleccionado|la seleccion|seleccion)$/i;

/**
 * “escribe hola en telegram” / “escribe espera” (Telegram by default).
 * Body is taken VERBATIM from the original utterance (no word stripping).
 */
export function detectTypeIntoApp(text: string): TypeIntoAppCommand | null {
  const raw = text.trim();
  if (!raw) return null;

  const lower = fold(raw)
    .replace(/^(noe|noelia|noye|noea|lia|mori|toy|no)\s+/i, "")
    .replace(/\b(esribie|esribe|escribi|escribie|escriv|escriber)\b/g, "escribe")
    .replace(/\b(telegra|telegran|telegarm|telegrama)\b/g, "telegram");

  if (!WRITE_RE.test(lower)) return null;

  if (/\b(cursor|modo dictado)\b/.test(lower) && !findApp(lower)) {
    return null;
  }

  // Pure paste-from-clipboard → screen_copy owns it
  if (
    /\b(pega|pegar)\b/.test(lower) &&
    !/\b(escribe|escribir|escribeme|dicta|manda|envia)\b/.test(lower)
  ) {
    const probe = extractVerbatimBody(raw) || "";
    if (!probe.trim() || CLIPBOARD_BODY.test(fold(probe))) {
      return null;
    }
  }

  const openChat =
    /\b(chat\s+(?:que\s+tengo\s+)?abierto|chat\s+actual|chat\s+abierto|cualquier\s+chat|el\s+chat|ese\s+chat|este\s+chat|conversacion\s+abierta|ventana\s+abierta|chat\s+de\s+telegram|chat\s+de\s+whatsapp)\b/.test(
      lower,
    ) || /\ben\s+(?:el\s+)?chat\b/.test(lower);

  let appHit = findApp(lower);
  if (!appHit && openChat) {
    appHit = { app: "Telegram", label: "Telegram" };
  }
  if (!appHit && /\bnota/.test(lower)) {
    appHit = { app: "Notes", label: "Notas" };
  }
  if (!appHit && /\brecordatorio/.test(lower)) {
    appHit = { app: "Reminders", label: "Recordatorios" };
  }
  if (!appHit && /\ben\s+(?:el\s+)?chat\b/.test(lower)) {
    appHit = { app: "Telegram", label: "Telegram" };
  }
  if (!appHit && /\ben\s+(telegram|whatsapp|discord|mensajes|recordatorios)\b/.test(lower)) {
    const m = lower.match(/\ben\s+(telegram|whatsapp|discord|mensajes|recordatorios)\b/);
    const key = m?.[1] || "telegram";
    const map: Record<string, { app: string; label: string }> = {
      telegram: { app: "Telegram", label: "Telegram" },
      whatsapp: { app: "WhatsApp", label: "WhatsApp" },
      discord: { app: "Discord", label: "Discord" },
      mensajes: { app: "Messages", label: "Mensajes" },
      recordatorios: { app: "Reminders", label: "Recordatorios" },
    };
    appHit = map[key];
  }

  // Default destination: Telegram (open chat) — “escribe espera”
  if (!appHit) {
    appHit = { app: "Telegram", label: "Telegram" };
  }

  const { app, label } = appHit;

  const newDocument =
    /\b(nota\s+nueva|nueva\s+nota|documento\s+nuevo|nuevo\s+recordatorio)\b/.test(lower) ||
    (app === "Notes" && /\bnueva\b/.test(lower)) ||
    (app === "Reminders" && /\b(nuevo|nueva|crea)\b/.test(lower));

  // Verbatim body from original speech — do NOT delete “ya/nada/ahora”
  let body = extractVerbatimBody(raw).trim();
  body = stripOnlyDestinationShell(body);

  if (body && CLIPBOARD_BODY.test(fold(body))) {
    return null;
  }

  // Entire body is a complaint about the bot → ask what to write
  if (!body || COMPLAINT_ONLY.test(fold(body))) {
    return {
      app,
      label,
      text: "",
      newDocument,
      pressEnter: false,
    };
  }

  const wantsSend = /\b(manda|env[ií]a|enviar|mandalo|envialo)\b/i.test(raw);
  const isPasteOnly =
    /\b(pega|pegar)\b/i.test(raw) &&
    !/\b(escribe|escribir|escribeme|dicta|manda|env[ií]a)\b/i.test(raw);

  const pressEnter = isPasteOnly
    ? wantsSend
    : wantsSend ||
      app === "Reminders" ||
      ((app === "Telegram" ||
        app === "WhatsApp" ||
        app === "Messages" ||
        app === "Discord" ||
        openChat) &&
        /\b(escribe|escribir|escribeme|dicta|dictame)\b/i.test(raw));

  return {
    app,
    label,
    text: body,
    newDocument: app === "Reminders" ? true : newDocument,
    pressEnter,
  };
}

/**
 * Pull the message body from the ORIGINAL string (keeps accents/casing).
 * Patterns mirror the spoken command shell only.
 */
function extractVerbatimBody(raw: string): string {
  const t = raw.trim();

  // “escribe en telegram HOLA …”
  const afterDest = t.match(
    new RegExp(
      `\\b${WRITE_WORD}\\s+en\\s+${DEST}\\b(?:\\s+de\\s+\\w+)?\\s*[,:]?\\s*(.+)$`,
      "i",
    ),
  );
  if (afterDest?.[1]) return afterDest[1].trim();

  // “escribe HOLA en telegram”
  const between = t.match(
    new RegExp(
      `\\b${WRITE_WORD}\\s+(.+?)\\s+en\\s+${DEST}\\b`,
      "i",
    ),
  );
  if (between?.[1] && !/^(el|la|un|una|en)$/i.test(between[1].trim())) {
    return between[1].trim();
  }

  // “en telegram escribe HOLA”
  const destThen = t.match(
    new RegExp(
      `\\b${DEST}\\b.{0,40}?\\b${WRITE_WORD}\\s*[,:]?\\s*(.+)$`,
      "i",
    ),
  );
  if (destThen?.[1]) return destThen[1].trim();

  // “escribe HOLA” / “escribe, espera”
  const plain = t.match(
    new RegExp(`\\b${WRITE_WORD}\\s*[,:]?\\s*(.+)$`, "i"),
  );
  return plain?.[1]?.trim() || "";
}

/** Remove only destination shell crumbs, never message words. */
function stripOnlyDestinationShell(body: string): string {
  return body
    .replace(
      new RegExp(`^(en\\s+)?${DEST}\\s*[,:]?\\s*`, "i"),
      "",
    )
    .replace(
      new RegExp(`\\s+en\\s+${DEST}\\s*$`, "i"),
      "",
    )
    .replace(/^(noe|noelia|mori)\s*[,:]?\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Only expand date/time meta-requests. Never rewrite normal messages.
 */
export function resolveTextToType(raw: string): string {
  const t = raw.trim();
  if (!t) return "";

  const n = fold(t);
  if (
    /\b(que\s+dia\s+es\s+hoy|que\s+fecha\s+es\s+hoy|la\s+fecha\s+de\s+hoy|fecha\s+de\s+hoy)\b/.test(
      n,
    ) ||
    n === "que dia es hoy" ||
    n === "que dia es"
  ) {
    return new Date().toLocaleDateString("es-ES", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  if (/\b(que\s+hora\s+es|la\s+hora)\b/.test(n) || n === "la hora") {
    return new Date().toLocaleTimeString("es-ES", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return t;
}
