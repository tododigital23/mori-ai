import type { ChatMessage, MoriConfig } from "../types";
import { buildMemoryContext } from "../memory/db";
import { gatherLiveContext } from "../info/liveContext";

export type OptimizedContext = {
  /** Short system addendum (memory + live + project) */
  contextBlock: string;
  /** Only the turns that matter for this request */
  messages: ChatMessage[];
  /** Active project path if known */
  projectPath: string;
  /** Approx chars sent (for debugging / cost awareness) */
  approxChars: number;
};

const MAX_RECENT_TURNS = 4;
const MAX_MSG_CHARS = 900;
const MAX_CONTEXT_CHARS = 2200;

function clip(s: string, n: number) {
  const t = s.trim();
  if (t.length <= n) return t;
  return `${t.slice(0, n - 1)}…`;
}

/**
 * Build a lean prompt context — never dump the full chat history.
 * 1) recent turns  2) related memory  3) live facts  4) project path
 */
export async function buildOptimizedContext(
  config: MoriConfig,
  userText: string,
  history: ChatMessage[],
  opts?: { includeLive?: boolean },
): Promise<OptimizedContext> {
  const projectPath = (config.projectPath || "").trim();

  const recent = history
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-MAX_RECENT_TURNS)
    .map((m) => ({
      ...m,
      content: clip(m.content, MAX_MSG_CHARS),
    }));

  // Ensure latest user turn is present
  const last = recent[recent.length - 1];
  if (!last || last.role !== "user" || last.content !== clip(userText, MAX_MSG_CHARS)) {
    // caller usually already appended userMsg; keep as-is
  }

  const [memory, live] = await Promise.all([
    buildMemoryContext(config, userText).catch(() => ""),
    opts?.includeLive === false
      ? Promise.resolve("")
      : gatherLiveContext(
          userText,
          config.city,
          config.useLiveLocation !== false,
          "es",
        ).catch(() => ""),
  ]);

  const parts: string[] = [];
  if (projectPath) {
    parts.push(`Proyecto activo: ${projectPath}`);
  }
  if (memory) {
    parts.push(`Memoria relevante:\n${clip(memory, 900)}`);
  }
  if (live) {
    parts.push(`Contexto en vivo:\n${clip(live, 700)}`);
  }

  let contextBlock = parts.join("\n\n").trim();
  if (contextBlock.length > MAX_CONTEXT_CHARS) {
    contextBlock = clip(contextBlock, MAX_CONTEXT_CHARS);
  }

  const approxChars =
    contextBlock.length +
    recent.reduce((n, m) => n + m.content.length, 0) +
    userText.length;

  return {
    contextBlock,
    messages: recent,
    projectPath,
    approxChars,
  };
}
