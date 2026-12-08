import { invoke } from "@tauri-apps/api/core";
import { getToolDef, type MoriToolDef } from "./tools";

export type ToolResult = {
  ok: boolean;
  /** Text content for the model (MCP-style) */
  content: string;
  isError: boolean;
  tool: string;
};

function axHint(msg: string): string {
  if (/accesib|accessibility|osascript|pulsacion|keystroke|1002|trusted/i.test(msg)) {
    return `${msg} → Activa Accesibilidad (MORI AI en azul), cierra y reabre MORI.`;
  }
  if (/automatiz|apple.?script|safari.?js|javascript from apple/i.test(msg)) {
    return `${msg} → Automatización: MORI AI → Safari/System Events. Safari: Desarrollo → Permitir JS desde eventos de Apple.`;
  }
  return msg;
}

async function invokeMapped(
  def: MoriToolDef,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (def.name) {
    case "open_app_or_url":
      await invoke("open_external", { target: String(args.target || "") });
      return `Opened ${args.target}`;
    case "open_url_in_browser":
      await invoke("open_url_in_app", {
        app: String(args.app || "Safari"),
        url: String(args.url || ""),
      });
      return `Opened URL in ${args.app || "Safari"}`;
    case "quit_app":
      return await invoke<string>("quit_app", { name: String(args.name || "") });
    case "type_in_app":
      await invoke("type_in_app", {
        app: String(args.app || ""),
        text: String(args.text || ""),
        newDocument: Boolean(args.newDocument),
        pressEnter: args.pressEnter === true,
      });
      return args.pressEnter === true
        ? `Typed and sent in ${args.app}`
        : `Typed in ${args.app} (not sent — pressEnter false)`;
    case "clipboard_get":
      return await invoke<string>("get_clipboard_text");
    case "clipboard_set":
      await invoke("set_clipboard_text", { text: String(args.text || "") });
      return "Clipboard updated";
    case "read_browser":
      return await invoke<string>("read_browser_text", {
        browser: args.browser == null ? null : String(args.browser),
      });
    case "capture_screen": {
      const b64 = await invoke<string>("capture_screen_base64");
      const len = b64?.length || 0;
      return `screen_png_base64_length=${len} (use vision separately if needed; raw PNG omitted from tool result)`;
    }
    case "create_reminder":
      return await invoke<string>("create_reminder", {
        title: String(args.title || ""),
      });
    case "desktop_action":
      return await invoke<string>("desktop_action", {
        action: String(args.action || ""),
      });
    case "run_shell":
      return await invoke<string>("run_shell", {
        command: String(args.command || ""),
      });
    case "get_front_app":
      return await invoke<string>("get_front_app");
    default:
      throw new Error(`Unknown tool: ${def.name}`);
  }
}

/**
 * Execute one tool via Tauri. Never throws — returns isError for the Brain.
 */
export async function executeTool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolResult> {
  const def = getToolDef(name);
  if (!def) {
    return {
      ok: false,
      isError: true,
      tool: name,
      content: `Unknown tool: ${name}`,
    };
  }

  // Safe defaults
  if (name === "type_in_app" && args.pressEnter === undefined) {
    args = { ...args, pressEnter: false };
  }

  try {
    const raw = await invokeMapped(def, args);
    let content =
      typeof raw === "string" ? raw : JSON.stringify(raw ?? "ok");
    // Cap huge browser dumps for the model
    if (content.length > 6000) {
      content = `${content.slice(0, 6000)}\n…[truncated]`;
    }
    return { ok: true, isError: false, tool: name, content };
  } catch (err) {
    const msg = axHint((err as Error).message || String(err));
    return { ok: false, isError: true, tool: name, content: msg };
  }
}

/** Gather live Agent context for the Brain system prompt. */
export async function gatherLiveAgentContext(): Promise<string> {
  const lines: string[] = [];
  try {
    const front = await invoke<string>("get_front_app");
    lines.push(`App en primer plano: ${front || "(desconocida)"}`);
  } catch {
    lines.push("App en primer plano: (no disponible)");
  }
  try {
    const ax = await invoke<boolean>("check_accessibility");
    lines.push(`Accesibilidad: ${ax ? "OK" : "FALTA — activar MORI AI en Privacidad"}`);
  } catch {
    lines.push("Accesibilidad: (no comprobada)");
  }
  try {
    const clip = await invoke<string>("get_clipboard_text");
    const n = (clip || "").trim().length;
    lines.push(
      n
        ? `Portapapeles: ${n} caracteres (no se muestran aquí)`
        : "Portapapeles: vacío",
    );
  } catch {
    lines.push("Portapapeles: (no leído)");
  }
  return lines.join("\n");
}
