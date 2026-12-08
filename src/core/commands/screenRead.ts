import { APP_CATALOG } from "./apps";

export type ScreenCopyDestination =
  | { kind: "speak" }
  | { kind: "clipboard" }
  | {
      kind: "app";
      app: string;
      label: string;
      newDocument: boolean;
      pressEnter: boolean;
    };

export type ScreenCopyCommand = {
  /** auto = clipboard if non-empty, else screen OCR */
  source: "auto" | "screen" | "clipboard" | "selection" | "browser";
  /** Preferred browser when source is browser */
  browserApp?: string;
  destination: ScreenCopyDestination;
};

function normalize(text: string) {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.,!?;:¡¿]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b(telegra|telegran|telegarm)\b/g, "telegram")
    .replace(/\b(pegalo|pegame|pegamelo|pegamela|pegala|pegalos|pegalas)\b/g, "pega")
    .replace(/\b(copialo|copiala|copiamelo|copiamela|copiame)\b/g, "copia")
    .trim();
}

function findApp(lower: string): { app: string; label: string } | null {
  for (const row of APP_CATALOG) {
    if (row.match.test(lower)) {
      return { app: row.app, label: row.label };
    }
  }
  if (/\bnota/.test(lower)) return { app: "Notes", label: "Notas" };
  if (/\b(chat\s+abierto|chat\s+actual)\b/.test(lower)) {
    return { app: "Telegram", label: "Telegram" };
  }
  return null;
}

function resolveBrowser(lower: string): string | undefined {
  if (/\bchrome\b/.test(lower)) return "Google Chrome";
  if (/\bfirefox\b/.test(lower)) return "Firefox";
  if (/\barc\b/.test(lower)) return "Arc";
  if (/\bedge\b/.test(lower)) return "Microsoft Edge";
  if (/\bsafari\b/.test(lower)) return "Safari";
  return undefined;
}

/**
 * “cópame el texto y pégalo en una nota / telegram”, “lee safari”, “pegalo en telegram”, etc.
 */
export function detectScreenCopy(text: string): ScreenCopyCommand | null {
  const lower = normalize(text);

  const mentionsScreen =
    /\b(pantalla|pantaya|panta(?:lla)?|screen|monitor)\b/.test(lower) ||
    /\b(lo que (?:hay|pone|se ve)|texto (?:de |en )?(?:la )?pant)\b/.test(lower) ||
    /\b(lee(?:me)?|leer)\s+(?:la |mi |esta )?(?:pantalla|pantaya|panta|screen)\b/.test(
      lower,
    ) ||
    /\b(copia|copiar).{0,40}\b(pantalla|pantaya|screen)\b/.test(lower);

  const mentionsSelection =
    /\b(seleccion(?:ado|ada|ados|adas)?|lo seleccionado|la seleccion|texto seleccionado)\b/.test(
      lower,
    );

  const mentionsBrowser =
    /\b(safari|chrome|firefox|arc|edge|navegador)\b/.test(lower) ||
    /\b(pagina(?:\s+web)?|esta\s+pagina|la\s+web|sitio\s+web)\b/.test(lower);

  const readBrowser =
    /\b(lee(?:me)?|leer|leeme|que pone|dime que (?:pone|hay)|resume)\b/.test(lower) &&
    mentionsBrowser;

  const copyPasteFlow =
    /\b(copia|copiar|coge|cogeme|toma|tomame)\b/.test(lower) &&
    /\b(pega|pegar|nota|notas|telegram|whatsapp|chat|revisa(?:rlo)?)\b/.test(lower);

  // “pegalo en telegram” / “pega esto en notas” — clipboard → app (no tipeo de “esto”)
  const pasteOnly =
    /\b(pega|pegar)\b/.test(lower) &&
    !!findApp(lower) &&
    !/\b(escribe|escribir|escribeme|dicta|manda|envia)\b/.test(lower) &&
    (/\b(esto|eso|lo|el texto|portapapeles|clipboard|seleccion)\b/.test(lower) ||
      /\bpega\s+en\b/.test(lower) ||
      mentionsSelection);

  const readOnly =
    /\b(lee(?:me)?|leer|leeme|que pone|que hay escrito|que se ve|dime que (?:pone|hay)|resume)\b/.test(
      lower,
    ) &&
    (mentionsScreen || mentionsBrowser || /\b(aqui|eso|esto)\b/.test(lower));

  if (
    !mentionsScreen &&
    !copyPasteFlow &&
    !readOnly &&
    !pasteOnly &&
    !readBrowser &&
    !mentionsSelection
  ) {
    return null;
  }

  // Avoid stealing plain “escribe hola en telegram”
  if (
    /\b(escribe|escribir|escribeme|dicta|manda|envia)\b/.test(lower) &&
    !mentionsScreen &&
    !mentionsBrowser &&
    !mentionsSelection &&
    !/\b(texto|pantalla|esto|eso|copi|pega)\b/.test(lower)
  ) {
    return null;
  }

  let source: ScreenCopyCommand["source"] = "auto";
  if (readBrowser || (mentionsBrowser && !mentionsScreen && !mentionsSelection)) {
    source = "browser";
  } else if (mentionsSelection) {
    source = "selection";
  } else if (mentionsScreen && readOnly) {
    // “lee la pantalla” with selection → try selection first via screen pipeline
    source = "screen";
  } else if (mentionsScreen) {
    source = "screen";
  } else if (
    pasteOnly ||
    /\bportapapeles|clipboard|ya copiad\b/.test(lower)
  ) {
    source = "clipboard";
  } else if (readOnly) {
    // “lee esto / lee lo que hay” with selection implied
    source = "selection";
  }

  const browserApp = source === "browser" ? resolveBrowser(lower) : undefined;

  // Just read aloud
  if (
    (readOnly || readBrowser || /\b(lee(?:me)?|que pone|resume)\b/.test(lower)) &&
    !/\b(pega|nota|telegram|whatsapp|chat|guarda)\b/.test(lower)
  ) {
    return { source, browserApp, destination: { kind: "speak" } };
  }

  // Clipboard only
  if (/\b(portapapeles|clipboard)\b/.test(lower) && !findApp(lower)) {
    return { source, browserApp, destination: { kind: "clipboard" } };
  }

  const appHit = findApp(lower);
  if (appHit) {
    const newDocument =
      appHit.app === "Notes" &&
      (/\b(nueva|nuevo|revisa(?:rlo)?|mas tarde|para luego|guardame)\b/.test(lower) ||
        /\bun(?:a)?\s+nota\b/.test(lower));
    // Paste/copy into chat must NOT auto-send. Only Enter if user says manda/envía.
    const pressEnter = /\b(manda|envia|enviar|mandalo|envialo)\b/.test(lower);

    return {
      source,
      browserApp,
      destination: {
        kind: "app",
        app: appHit.app,
        label: appHit.label,
        newDocument: appHit.app === "Notes" ? newDocument || true : newDocument,
        pressEnter,
      },
    };
  }

  if (copyPasteFlow || mentionsScreen || mentionsSelection || readBrowser) {
    return { source, browserApp, destination: { kind: "clipboard" } };
  }

  return null;
}
