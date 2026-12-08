/** Natural-language → desktop_action ids. */

export type DesktopCommand = {
  action: string;
  label: string;
  /** Destructive / needs confirm */
  confirm?: boolean;
};

function normalize(text: string) {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.,!?;:¡¿]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const RULES: Array<{ re: RegExp; action: string; label: string; confirm?: boolean }> = [
  { re: /\b(sube|subir)\s+(el\s+)?volumen\b|\bvolumen\s+arriba\b/, action: "volume_up", label: "subir volumen" },
  { re: /\b(baja|bajar)\s+(el\s+)?volumen\b|\bvolumen\s+abajo\b/, action: "volume_down", label: "bajar volumen" },
  { re: /\b(silencio|mutear|mutea|pon\s+en\s+silencio)\b/, action: "mute", label: "silencio" },
  { re: /\b(quita\s+el\s+silencio|desmutea|unmute)\b/, action: "unmute", label: "quitar silencio" },
  { re: /\b(captura\s+de\s+pantalla|haz\s+una\s+captura|screenshot|captura\s+pantalla)\b/, action: "screenshot", label: "captura" },
  { re: /\b(captura\s+completa|foto\s+de\s+pantalla\s+completa)\b/, action: "screenshot_full", label: "captura completa" },
  { re: /\b(bloquea\s+(la\s+)?pantalla|bloquear\s+(el\s+)?mac|lock\s+screen)\b/, action: "lock", label: "bloquear", confirm: true },
  { re: /\b(duerme\s+el\s+mac|pon\s+a\s+dormir|suspende|sleep)\b/, action: "sleep", label: "dormir", confirm: true },
  { re: /\b(abre\s+spotlight|busca\s+en\s+spotlight)\b/, action: "spotlight", label: "Spotlight" },
  { re: /\b(mission\s*control|vista\s+de\s+mision)\b/, action: "mission_control", label: "Mission Control" },
  { re: /\b(muestra\s+el\s+escritorio|mostrar\s+escritorio)\b/, action: "show_desktop", label: "escritorio" },
  { re: /\b(oculta\s+las\s+otras|ocultar\s+otras)\b/, action: "hide_others", label: "ocultar otras" },
  { re: /\b(cierra\s+la\s+app|cierra\s+aplicacion|quita\s+la\s+app)\b/, action: "quit_front", label: "cerrar app", confirm: true },
  { re: /\b(cierra\s+la\s+ventana|cerrar\s+ventana)\b/, action: "close_window", label: "cerrar ventana" },
  { re: /\b(minimiza|minimizar)\b/, action: "minimize", label: "minimizar" },
  { re: /\b(copia\s+(esto|eso)|copiar)\b/, action: "copy", label: "copiar" },
  { re: /\b(pega\s+(esto|eso)|pegar)\b/, action: "paste", label: "pegar" },
  { re: /\b(deshaz|deshacer)\b/, action: "undo", label: "deshacer" },
  { re: /\b(selecciona\s+todo|seleccionar\s+todo)\b/, action: "select_all", label: "seleccionar todo" },
  { re: /\b(pausa|play|reproduce|reproducir|play\s*pause)\b/, action: "media_play_pause", label: "play/pausa" },
  { re: /\b(siguiente\s+(cancion|pista)|next\s+track)\b/, action: "next_track", label: "siguiente" },
  { re: /\b(anterior\s+(cancion|pista)|previous\s+track)\b/, action: "prev_track", label: "anterior" },
  { re: /\b(vacia\s+la\s+papelera|vaciar\s+papelera)\b/, action: "empty_trash", label: "vaciar papelera", confirm: true },
  { re: /\b(modo\s+oscuro|dark\s*mode|cambia\s+el\s+tema)\b/, action: "dark_mode", label: "modo oscuro" },
  // App / system updates
  {
    re: /\b(actualiza(?:r)?\s+(con\s+)?(?:home)?brew|upgrade\s+brew|brew\s+upgrade)\b/,
    action: "brew_upgrade",
    label: "actualizar Homebrew",
  },
  {
    re: /\b(que\s+hay\s+(?:en\s+)?brew|brew\s+outdated|paquetes\s+pendientes\s+(?:de\s+)?brew)\b/,
    action: "brew_outdated",
    label: "ver Homebrew pendiente",
  },
  {
    re: /\b(abre\s+(?:la\s+)?(?:app\s+)?store(?:\s+de\s+actualizaciones)?|actualizaciones\s+(?:de\s+la\s+)?app\s+store)\b/,
    action: "open_app_store_updates",
    label: "App Store · actualizaciones",
  },
  {
    re: /\b(abre\s+(?:la\s+)?actualizaci[oó]n\s+(?:de\s+)?(?:software|sistema)|software\s+update|actualizaci[oó]n\s+de\s+software)\b/,
    action: "open_software_update",
    label: "Actualización de Software",
  },
  {
    re: /\b(actualiza(?:r)?\s+(?:las\s+|mis\s+)?(?:apps|aplicaciones|programas)|ayuda(?:me)?\s+a\s+actualizar|hay\s+actualizaciones|instala(?:r)?\s+(?:las\s+)?actualizaciones|update\s+(?:my\s+)?apps)\b/,
    action: "update_apps",
    label: "ayudar a actualizar apps",
  },
];

export function detectDesktopCommand(text: string): DesktopCommand | null {
  const lower = normalize(text);
  // Don't steal "abre Telegram" etc.
  if (/\b(abre|abrir|activa|trae|lanza)\b/.test(lower) && /\b(telegram|discord|cursor|chrome|safari|spotify|slack)\b/.test(lower)) {
    return null;
  }
  for (const rule of RULES) {
    if (rule.re.test(lower)) {
      return { action: rule.action, label: rule.label, confirm: rule.confirm };
    }
  }
  return null;
}

export type LocationVoice =
  | { type: "where" }
  | { type: "enable" }
  | { type: "disable" }
  | { type: "permissions" }
  | { type: "ultra_permissions" };

export function detectLocationCommand(text: string): LocationVoice | null {
  const lower = normalize(text);
  if (/\b(donde estoy|donde estamos|mi ubicacion|en que ciudad estoy)\b/.test(lower)) {
    return { type: "where" };
  }
  if (
    /\b(activa(?:r)?(?:\s+la)?\s+ubicacion|usa\s+mi\s+ubicacion|permiso\s+de\s+ubicacion|enable\s+location)\b/.test(
      lower,
    )
  ) {
    return { type: "enable" };
  }
  if (/\b(desactiva(?:r)?(?:\s+la)?\s+ubicacion|no\s+uses\s+ubicacion)\b/.test(lower)) {
    return { type: "disable" };
  }
  if (
    /\b(modo\s+admin|ultra\s+admin|todos\s+los\s+permisos|dame\s+todos\s+los\s+permisos|permisos\s+completos|sin\s+restricciones|acceso\s+total)\b/.test(
      lower,
    )
  ) {
    return { type: "ultra_permissions" };
  }
  if (
    /\b(abre\s+(los\s+)?permisos|permisos\s+del\s+mac|accesibilidad|automatizacion)\b/.test(
      lower,
    )
  ) {
    return { type: "permissions" };
  }
  return null;
}

/** “ejecuta ls”, “corre en terminal: …” */
export function detectShellCommand(text: string): string | null {
  const lower = normalize(text);
  const m =
    lower.match(/\b(?:ejecuta|ejecutar|corre|corre\s+en\s+terminal|run)\s*[:\s]+(.+)$/i) ||
    lower.match(/\ben\s+terminal\s+(.+)$/i);
  const cmd = m?.[1]?.trim();
  if (!cmd || cmd.length < 2) return null;
  if (/^(por favor|please)$/i.test(cmd)) return null;
  return cmd;
}
