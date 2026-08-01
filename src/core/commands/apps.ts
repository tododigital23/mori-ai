/** macOS apps MORI can open / bring to front by voice. */
export type AppTarget = { app: string; label: string };

/** Spoken forms → macOS application name (`open -a`). */
export const APP_CATALOG: Array<{ match: RegExp; app: string; label: string }> = [
  { match: /\btelegram\b/, app: "Telegram", label: "Telegram" },
  { match: /\bdiscord\b/, app: "Discord", label: "Discord" },
  { match: /\bspotify\b/, app: "Spotify", label: "Spotify" },
  { match: /\bslack\b/, app: "Slack", label: "Slack" },
  { match: /\b(notion)\b/, app: "Notion", label: "Notion" },
  { match: /\b(figma)\b/, app: "Figma", label: "Figma" },
  { match: /\b(finder|archivos)\b/, app: "Finder", label: "Finder" },
  { match: /\b(terminal|iterm)\b/, app: "Terminal", label: "Terminal" },
  { match: /\b(cursor)\b/, app: "Cursor", label: "Cursor" },
  {
    match: /\b(visual studio code|vs ?code|codigo)\b/,
    app: "Visual Studio Code",
    label: "VS Code",
  },
  { match: /\b(notes|notas)\b/, app: "Notes", label: "Notas" },
  { match: /\b(calendar|calendario)\b/, app: "Calendar", label: "Calendario" },
  { match: /\b(mail|correo)\b/, app: "Mail", label: "Mail" },
  { match: /\b(messages|mensajes)\b/, app: "Messages", label: "Mensajes" },
  { match: /\b(facetime)\b/, app: "FaceTime", label: "FaceTime" },
  { match: /\b(photos|fotos)\b/, app: "Photos", label: "Fotos" },
  { match: /\b(music|musica|apple music)\b/, app: "Music", label: "Music" },
  { match: /\b(reminders|recordatorios)\b/, app: "Reminders", label: "Recordatorios" },
  { match: /\b(settings|ajustes del sistema|preferencias)\b/, app: "System Settings", label: "Ajustes del sistema" },
  { match: /\b(calculator|calculadora)\b/, app: "Calculator", label: "Calculadora" },
  { match: /\b(zoom)\b/, app: "zoom.us", label: "Zoom" },
  { match: /\b(whatsapp)\b/, app: "WhatsApp", label: "WhatsApp" },
  { match: /\b(chrome|google chrome)\b/, app: "Google Chrome", label: "Chrome" },
  { match: /\b(safari)\b/, app: "Safari", label: "Safari" },
  { match: /\b(firefox)\b/, app: "Firefox", label: "Firefox" },
  { match: /\b(edge)\b/, app: "Microsoft Edge", label: "Edge" },
  { match: /\b(arc)\b/, app: "Arc", label: "Arc" },
];

const CONTROL_VERB =
  /\b(abre|abrir|abrete|abrelo|abreme|open|trae|traer|traeme|activa(?:r)?|activame|muestra|mostrar|muestrame|lanza|lanzar|enciende|pon(?:me)?|ponme|cambia(?:te)?\s+a|ve\s+a|focus|enfoca)\b/;

const CLOSE_VERB =
  /\b(cierra|cerrar|cierra(?:me|lo|la)?|quita|quitar|cerrame|close|quit|sal(?:te)?\s+de|apaga|sierra)\b/;

function normalizeLocal(text: string) {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.,!?;:¡¿]+/g, " ")
    .replace(/\s+/g, " ")
    // STT: “sierra” → cierra
    .replace(/\bsierra\b/g, "cierra")
    .trim();
}

/** “cierra Safari”, “cierra el navegador”, “cierra Safari o Firefox” */
export function detectQuitApp(text: string): AppTarget | null {
  const lower = normalizeLocal(text);
  if (!CLOSE_VERB.test(lower)) return null;

  // Window-only → not quit app (handled by desktop)
  if (
    /\b(la\s+)?ventana\b/.test(lower) &&
    !/\b(safari|chrome|firefox|edge|arc|navegador)\b/.test(lower)
  ) {
    return null;
  }
  if (/\b(pestana|tab)\b/.test(lower)) return null;

  // Collect every mentioned app (Safari o Firefox → both)
  const apps: AppTarget[] = [];
  for (const row of APP_CATALOG) {
    if (row.match.test(lower)) {
      if (!apps.some((a) => a.app === row.app)) {
        apps.push({ app: row.app, label: row.label });
      }
    }
  }

  // “el navegador” alone → Safari
  if (
    apps.length === 0 &&
    /\bnavegador\b/.test(lower) &&
    !/\b(chrome|firefox|edge|arc|google)\b/.test(lower)
  ) {
    apps.push({ app: "Safari", label: "Safari" });
  }

  if (apps.length > 0) {
    return {
      app: apps.map((a) => a.app).join(" o "),
      label: apps.map((a) => a.label).join(" y "),
    };
  }

  const generic = lower.match(
    /(?:cierra|cerrar|quita|quitar|close|quit|sal(?:te)?\s+de)\s+(?:el\s+|la\s+)?(?:app\s+)?(?:de\s+)?([a-z][a-z0-9 ]{1,40})$/,
  );
  if (generic?.[1]) {
    const raw = generic[1]
      .replace(/\b(por favor|please|ya|ahora|navegador)\b/g, "")
      .trim();
    if (raw.length < 2) return null;
    if (/^(noe|mori|noelia|asistente|ventana|app)$/.test(raw)) return null;
    if (/^navegador$/.test(raw)) return { app: "Safari", label: "Safari" };
    const titled = raw
      .split(/\s+/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
    return { app: titled, label: titled };
  }

  return null;
}

export function detectAppControl(normalizedText: string): AppTarget | null {
  const lower = normalizedText;
  if (!CONTROL_VERB.test(lower) && !/\b(app|aplicacion)\b/.test(lower)) {
    return null;
  }

  for (const row of APP_CATALOG) {
    if (row.match.test(lower)) {
      return { app: row.app, label: row.label };
    }
  }

  // "abre la app de Foo" / "abre Foo"
  const generic =
    lower.match(
      /(?:app|aplicacion)\s+(?:de\s+)?([a-z0-9][\w ]{1,40})$/,
    ) ||
    lower.match(
      /(?:abre|abrir|open|trae|activa(?:r)?|muestra|lanza)\s+(?:la\s+)?(?:app\s+)?(?:de\s+)?([a-z][a-z0-9 ]{1,40})$/,
    );

  if (generic?.[1]) {
    const raw = generic[1]
      .replace(/\b(por favor|please|ya|ahora)\b/g, "")
      .trim();
    if (raw.length < 2) return null;
    // Skip wake words mistaken as apps
    if (/^(noe|mori|noelia|asistente)$/.test(raw)) return null;
    const titled = raw
      .split(/\s+/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
    return { app: titled, label: titled };
  }

  return null;
}
