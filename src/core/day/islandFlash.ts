import { emit } from "@tauri-apps/api/event";

/** Troko-style green check + short word on the island after a done action. */
export async function flashIslandOk(word: string): Promise<void> {
  const w = (word || "Listo").trim().slice(0, 18);
  try {
    await emit("mori://island-flash", { ok: true, word: w });
    await emit("mori://island-status", w);
  } catch {
    // overlay may be gone
  }
}

export async function flashIslandAlert(word: string): Promise<void> {
  const w = (word || "Aviso").trim().slice(0, 18);
  try {
    await emit("mori://island-flash", { ok: false, word: w });
    await emit("mori://island-status", w);
  } catch {
    // ignore
  }
}
