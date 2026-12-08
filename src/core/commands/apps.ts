/** macOS apps MORI can open / bring to front by voice. */
export type AppTarget = { app: string; label: string };

/**
 * Spoken forms → macOS application name (`open -a`).
 * Ordered: more specific aliases before generic ones.
 * Includes apps installed on this Mac + common Spanish names.
 */
export const APP_CATALOG: Array<{ match: RegExp; app: string; label: string }> = [
  // Chat / social (STT often hears “teléfonos / telegraf” for Telegram)
  { match: /\b(telegram|telegraf|telegra[mn]|telefonos?|telefono)\b/, app: "Telegram", label: "Telegram" },
  { match: /\bwhatsapp\b/, app: "WhatsApp", label: "WhatsApp" },
  { match: /\bsignal\b/, app: "Signal", label: "Signal" },
  { match: /\bdiscord\b/, app: "Discord", label: "Discord" },
  { match: /\bslack\b/, app: "Slack", label: "Slack" },
  { match: /\b(messages|mensajes)\b/, app: "Messages", label: "Mensajes" },
  { match: /\b(facetime)\b/, app: "FaceTime", label: "FaceTime" },

  // Browsers (specific before “navegador”)
  { match: /\b(google\s+chrome|chrome)\b/, app: "Google Chrome", label: "Chrome" },
  { match: /\bsafari\b/, app: "Safari", label: "Safari" },
  { match: /\b(firefox|firafox|firefax)\b/, app: "Firefox", label: "Firefox" },
  { match: /\b(microsoft\s+edge|edge)\b/, app: "Microsoft Edge", label: "Edge" },
  { match: /\barc\b/, app: "Arc", label: "Arc" },
  { match: /\bbrave\b/, app: "Brave Browser", label: "Brave" },

  // Dev / code
  { match: /\bcursor\b/, app: "Cursor", label: "Cursor" },
  {
    match: /\b(visual studio code|vs\s*code|vscode)\b/,
    app: "Visual Studio Code",
    label: "VS Code",
  },
  { match: /\b(android studio)\b/, app: "Android Studio", label: "Android Studio" },
  { match: /\bxcode\b/, app: "Xcode", label: "Xcode" },
  { match: /\b(terminal|iterm|consola)\b/, app: "Terminal", label: "Terminal" },
  { match: /\btermius\b/, app: "Termius", label: "Termius" },
  { match: /\bfilezilla\b/, app: "FileZilla", label: "FileZilla" },
  { match: /\b(github\s+desktop)\b/, app: "GitHub Desktop", label: "GitHub Desktop" },

  // Apple productivity
  { match: /\b(notes|notas)\b/, app: "Notes", label: "Notas" },
  { match: /\b(reminders|recordatorios)\b/, app: "Reminders", label: "Recordatorios" },
  { match: /\b(calendar|calendario)\b/, app: "Calendar", label: "Calendario" },
  { match: /\b(mail|correo)\b/, app: "Mail", label: "Mail" },
  { match: /\b(finder|archivos)\b/, app: "Finder", label: "Finder" },
  { match: /\b(preview|vista previa)\b/, app: "Preview", label: "Vista Previa" },
  { match: /\b(textedit|text edit|edicion de texto)\b/, app: "TextEdit", label: "TextEdit" },
  { match: /\b(shortcuts|atajos)\b/, app: "Shortcuts", label: "Atajos" },
  { match: /\b(maps|mapas)\b/, app: "Maps", label: "Mapas" },
  { match: /\b(photos|fotos)\b/, app: "Photos", label: "Fotos" },
  { match: /\b(music|musica|apple music)\b/, app: "Music", label: "Music" },
  { match: /\b(podcasts|podcast)\b/, app: "Podcasts", label: "Podcasts" },
  { match: /\b(books|libros)\b/, app: "Books", label: "Libros" },
  { match: /\b(freeform)\b/, app: "Freeform", label: "Freeform" },
  { match: /\b(stickies|notas adhesivas)\b/, app: "Stickies", label: "Stickies" },
  {
    match: /\b(system settings|ajustes del sistema|preferencias del sistema|preferencias)\b/,
    app: "System Settings",
    label: "Ajustes del sistema",
  },
  { match: /\b(calculator|calculadora)\b/, app: "Calculator", label: "Calculadora" },
  { match: /\b(activity monitor|monitor de actividad)\b/, app: "Activity Monitor", label: "Monitor de actividad" },
  { match: /\b(app store)\b/, app: "App Store", label: "App Store" },

  // Office / docs (installed + common)
  { match: /\b(microsoft\s+excel|excel)\b/, app: "Microsoft Excel", label: "Excel" },
  { match: /\b(microsoft\s+word|word)\b/, app: "Microsoft Word", label: "Word" },
  { match: /\b(microsoft\s+powerpoint|powerpoint)\b/, app: "Microsoft PowerPoint", label: "PowerPoint" },
  { match: /\b(wps\s*office|wpsoffice)\b/, app: "wpsoffice", label: "WPS Office" },
  { match: /\b(pages)\b/, app: "Pages", label: "Pages" },
  { match: /\b(numbers)\b/, app: "Numbers", label: "Numbers" },
  { match: /\b(keynote)\b/, app: "Keynote", label: "Keynote" },
  { match: /\b(notion)\b/, app: "Notion", label: "Notion" },
  { match: /\b(obsidian)\b/, app: "Obsidian", label: "Obsidian" },
  { match: /\bnotepad\b/, app: "Notepad", label: "Notepad" },

  // Design / media
  { match: /\b(figma)\b/, app: "Figma", label: "Figma" },
  { match: /\bcanva\b/, app: "Canva", label: "Canva" },
  { match: /\b(vlc)\b/, app: "VLC", label: "VLC" },
  { match: /\b(imovie)\b/, app: "iMovie", label: "iMovie" },
  { match: /\b(garageband)\b/, app: "GarageBand", label: "GarageBand" },
  { match: /\b(quicktime|quick\s*time)\b/, app: "QuickTime Player", label: "QuickTime" },
  { match: /\bemby\b/, app: "Emby", label: "Emby" },
  { match: /\bnetplayer\b/, app: "NetplayerApp", label: "Netplayer" },

  // Remote / VPN / utilities
  { match: /\banydesk\b/, app: "AnyDesk", label: "AnyDesk" },
  { match: /\b(airdroid)\b/, app: "AirDroid", label: "AirDroid" },
  { match: /\bnordvpn\b/, app: "NordVPN", label: "NordVPN" },
  { match: /\b(virtualbox|virtual box)\b/, app: "VirtualBox", label: "VirtualBox" },
  { match: /\bsteam\b/, app: "Steam", label: "Steam" },
  { match: /\b(zoom)\b/, app: "zoom.us", label: "Zoom" },

  // Music / other
  { match: /\bspotify\b/, app: "Spotify", label: "Spotify" },
  { match: /\b(nexus\s*hub|nexushub)\b/, app: "NexusHUB", label: "NexusHUB" },
];

const CONTROL_VERB =
  /\b(abre|abrir|abrete|abrelo|abreme|habre|hable|apre|open|trae|traer|traeme|activa(?:r)?|activame|muestra|mostrar|muestrame|lanza|lanzar|enciende|pon(?:me)?|ponme|cambia(?:te)?\s+a|ve\s+a|focus|enfoca)\b/;

const CLOSE_VERB =
  /\b(cierra|cerrar|cierrame|cierralo|cierrala|cerrame|quita|quitar|close|quit|sal(?:te)?\s+de|apaga|sierra|cierda|siera)\b/;

function normalizeLocal(text: string) {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.,!?;:¡¿]+/g, " ")
    .replace(/\s+/g, " ")
    // Whisper/macOS STT mangling of “abre …” / “cierra …”
    .replace(/\b(habre|hable|apre|abra|habrer|abrir)\b/g, "abre")
    .replace(/\b(cierda|siera|sierra|cierra(?:r)?)\b/g, "cierra")
    .replace(/\b(cierrame|cerrame)\b/g, "cierra")
    .trim();
}

/** “cierra Safari”, “cierra el navegador”, “cierra Safari o Firefox” */
export function detectQuitApp(text: string): AppTarget | null {
  const lower = normalizeLocal(text);
  if (!CLOSE_VERB.test(lower)) return null;

  if (
    /\b(la\s+)?ventana\b/.test(lower) &&
    !/\b(safari|chrome|firefox|edge|arc|navegador)\b/.test(lower)
  ) {
    return null;
  }
  if (/\b(pestana|tab)\b/.test(lower)) return null;

  const apps: AppTarget[] = [];
  for (const row of APP_CATALOG) {
    if (row.match.test(lower)) {
      if (!apps.some((a) => a.app === row.app)) {
        apps.push({ app: row.app, label: row.label });
      }
    }
  }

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
    /(?:cierra|cerrar|quita|quitar|close|quit|apaga|sal(?:te)?\s+de)\s+(?:el\s+|la\s+)?(?:app\s+)?(?:de\s+)?([a-z][a-z0-9 ]{1,40})$/,
  );
  if (generic?.[1]) {
    const raw = generic[1]
      .replace(/\b(por favor|please|ya|ahora|navegador)\b/g, "")
      .trim();
    if (raw.length < 2) return null;
    if (/^(noe|mori|noelia|lia|asistente|ventana|app)$/.test(raw)) return null;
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

  // “abre el navegador” → Safari (default on this Mac)
  if (/\bnavegador\b/.test(lower)) {
    return { app: "Safari", label: "Safari" };
  }

  // “abre el codigo / el editor” → Cursor
  if (/\b(el\s+)?(codigo|editor|ide)\b/.test(lower)) {
    return { app: "Cursor", label: "Cursor" };
  }

  const generic =
    lower.match(/(?:app|aplicacion)\s+(?:de\s+)?([a-z0-9][\w ]{1,40})$/) ||
    lower.match(
      /(?:abre|abrir|open|trae|activa(?:r)?|muestra|lanza)\s+(?:la\s+|el\s+)?(?:app\s+)?(?:de\s+)?([a-z][a-z0-9 ]{1,40})$/,
    );

  if (generic?.[1]) {
    const raw = generic[1]
      .replace(/\b(por favor|please|ya|ahora)\b/g, "")
      .trim();
    if (raw.length < 2) return null;
    if (/^(noe|mori|noelia|lia|asistente)$/.test(raw)) return null;
    const titled = raw
      .split(/\s+/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
    return { app: titled, label: titled };
  }

  return null;
}
