/**
 * MCP-style tool catalog for MORI Agent.
 * OpenAI function-calling schema → Tauri command map.
 */

export type ToolConfirmKind = false | true | "desktop_risky";

export type MoriToolDef = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** Tauri command name */
  mapsTo: string;
  requiresConfirm?: ToolConfirmKind;
};

export const MORI_TOOLS: MoriToolDef[] = [
  {
    name: "open_app_or_url",
    description:
      "Open or focus a macOS app (Telegram, Safari, Notes, Cursor…) or open a URL/https link.",
    parameters: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description: 'App name e.g. "Telegram" or URL e.g. "https://…"',
        },
      },
      required: ["target"],
    },
    mapsTo: "open_external",
  },
  {
    name: "open_url_in_browser",
    description: "Open a URL in a specific browser (Safari, Google Chrome, Firefox…).",
    parameters: {
      type: "object",
      properties: {
        app: { type: "string", description: 'Browser app name, default "Safari"' },
        url: { type: "string" },
      },
      required: ["url"],
    },
    mapsTo: "open_url_in_app",
  },
  {
    name: "quit_app",
    description: "Quit a macOS application by name.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: 'App name e.g. "Safari"' },
      },
      required: ["name"],
    },
    mapsTo: "quit_app",
    requiresConfirm: true,
  },
  {
    name: "type_in_app",
    description:
      "Type or paste text into an app (Telegram, Notes, WhatsApp…). Default pressEnter=false so chat messages are NOT sent unless the user asked to send/manda/envía.",
    parameters: {
      type: "object",
      properties: {
        app: { type: "string", description: 'e.g. "Telegram", "Notes"' },
        text: { type: "string" },
        newDocument: {
          type: "boolean",
          description: "Open a new note/document first (Notes)",
        },
        pressEnter: {
          type: "boolean",
          description: "Send with Enter after typing. Default false.",
        },
      },
      required: ["app", "text"],
    },
    mapsTo: "type_in_app",
  },
  {
    name: "clipboard_get",
    description: "Read current clipboard text.",
    parameters: { type: "object", properties: {} },
    mapsTo: "get_clipboard_text",
  },
  {
    name: "clipboard_set",
    description: "Put text on the clipboard.",
    parameters: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
    mapsTo: "set_clipboard_text",
  },
  {
    name: "read_browser",
    description:
      "Read visible text from the front browser tab (Safari/Chrome/…). Prefer when user says lee safari / lee la página.",
    parameters: {
      type: "object",
      properties: {
        browser: {
          type: ["string", "null"],
          description: 'e.g. "Safari", "Google Chrome", or null for frontmost',
        },
      },
    },
    mapsTo: "read_browser_text",
  },
  {
    name: "capture_screen",
    description:
      "Capture the screen as PNG base64 for OCR/vision. Use when user asks to read the screen.",
    parameters: { type: "object", properties: {} },
    mapsTo: "capture_screen_base64",
  },
  {
    name: "create_reminder",
    description: "Create a macOS Reminders item.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" } },
      required: ["title"],
    },
    mapsTo: "create_reminder",
  },
  {
    name: "desktop_action",
    description:
      "System hotkeys and helpers: copy/paste/volume/lock/sleep/media, plus app updates (update_apps opens Software Update + App Store; brew_upgrade upgrades Homebrew). Prefer copy before reading selection.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "volume_up",
            "volume_down",
            "mute",
            "unmute",
            "copy",
            "paste",
            "undo",
            "select_all",
            "lock",
            "sleep",
            "spotlight",
            "mission_control",
            "quit_front",
            "close_window",
            "minimize",
            "screenshot",
            "screenshot_full",
            "media_play_pause",
            "next_track",
            "prev_track",
            "empty_trash",
            "dark_mode",
            "update_apps",
            "open_software_update",
            "open_app_store_updates",
            "brew_outdated",
            "brew_upgrade",
          ],
        },
      },
      required: ["action"],
    },
    mapsTo: "desktop_action",
    requiresConfirm: "desktop_risky",
  },
  {
    name: "run_shell",
    description: "Run a local shell command on the Mac. Confirm with user for anything destructive.",
    parameters: {
      type: "object",
      properties: { command: { type: "string" } },
      required: ["command"],
    },
    mapsTo: "run_shell",
    requiresConfirm: true,
  },
  {
    name: "get_front_app",
    description: "Return the name of the frontmost macOS application.",
    parameters: { type: "object", properties: {} },
    mapsTo: "get_front_app",
  },
];

const BY_NAME = new Map(MORI_TOOLS.map((t) => [t.name, t]));

export function getToolDef(name: string): MoriToolDef | undefined {
  return BY_NAME.get(name);
}

/** OpenAI Chat Completions `tools` array. */
export function toOpenAiTools() {
  return MORI_TOOLS.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

export function toolRequiresConfirm(
  name: string,
  args: Record<string, unknown>,
): boolean {
  const def = BY_NAME.get(name);
  if (!def?.requiresConfirm) return false;
  if (def.requiresConfirm === true) return true;
  if (def.requiresConfirm === "desktop_risky") {
    const action = String(args.action || "").toLowerCase();
    return ["lock", "sleep", "quit_front", "empty_trash"].includes(action);
  }
  return false;
}
