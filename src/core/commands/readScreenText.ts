import { invoke } from "@tauri-apps/api/core";
import type { MoriConfig } from "../types";
import type { ScreenCopyCommand } from "./screenRead";

/**
 * Resolve text to speak/paste from selection, clipboard, browser, or screen OCR.
 */
export async function resolveScreenText(
  config: MoriConfig,
  sc: ScreenCopyCommand,
): Promise<string> {
  const { executeTool } = await import("../agent/runner");

  const fromClipboard = async () => {
    const clip = await executeTool("clipboard_get", {});
    return (clip.content || "").trim();
  };

  const copySelection = async () => {
    await executeTool("desktop_action", { action: "copy" });
    await new Promise((r) => setTimeout(r, 320));
    return fromClipboard();
  };

  const fromBrowser = async () => {
    const read = await executeTool("read_browser", {
      browser: sc.browserApp || null,
    });
    if (read.isError) throw new Error(read.content);
    return (read.content || "").trim();
  };

  const fromScreenOcr = async () => {
    const b64 = await invoke<string>("capture_screen_base64");
    if (!b64 || b64.length < 200) {
      throw new Error(
        "No pude capturar la pantalla. Activa Grabación de pantalla para MORI AI en Ajustes.",
      );
    }
    const { extractTextFromScreenImage } = await import("../ai/client");
    const text = (await extractTextFromScreenImage(config, b64)).trim();
    if (!text || text === "(sin texto legible)") {
      throw new Error("No vi texto legible en pantalla.");
    }
    return text;
  };

  // Prefer selection whenever the user asked to read / has selection
  if (sc.source === "selection") {
    const t = await copySelection();
    if (t.length >= 2) return t;
    throw new Error("No hay texto seleccionado. Selecciónalo y vuelve a pedírmelo.");
  }

  if (sc.source === "browser") {
    return fromBrowser();
  }

  if (sc.source === "clipboard") {
    const t = await fromClipboard();
    if (t.length >= 2) return t;
    throw new Error("El portapapeles está vacío.");
  }

  if (sc.source === "screen" || sc.source === "auto") {
    // 1) selection → 2) clipboard → 3) OCR
    try {
      const sel = await copySelection();
      if (sel.length >= 2) return sel;
    } catch {
      // continue
    }
    const clip = await fromClipboard();
    if (clip.length >= 2) return clip;
    if (sc.source === "screen" || sc.destination.kind === "speak") {
      return fromScreenOcr();
    }
    throw new Error(
      "No encontré texto. Selecciona algo, cópialo, o di «lee la pantalla».",
    );
  }

  throw new Error("No encontré texto para leer.");
}
