import { invoke } from "@tauri-apps/api/core";

/** Append a line to ~/.mori/agent.log (best-effort). */
export function agentLog(scope: string, detail: unknown) {
  const line = `[${new Date().toISOString()}] ${scope} ${safe(detail)}`;
  console.info(line);
  void invoke("append_agent_log", { line }).catch(() => undefined);
}

function safe(v: unknown): string {
  try {
    if (typeof v === "string") return v.slice(0, 500);
    return JSON.stringify(v).slice(0, 800);
  } catch {
    return String(v);
  }
}
