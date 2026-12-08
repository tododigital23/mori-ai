import { executeTool, gatherLiveAgentContext } from "../agent/runner";
import { toOpenAiTools, toolRequiresConfirm } from "../agent/tools";
import type { ChatMessage, MoriConfig } from "../types";
import { buildOptimizedContext } from "./context";
import { buildSystemPrompt } from "./personality";
import {
  getAiProvider,
  toChatTurns,
  type ChatTurn,
  type ToolCall,
} from "./provider";

export type PendingToolConfirm = {
  tool: string;
  args: Record<string, unknown>;
  label: string;
};

export type BrainTurnResult = {
  text: string;
  /** Tools that need user yes/no before running */
  pendingConfirm?: PendingToolConfirm;
  toolSummaries: string[];
};

const MAX_ROUNDS = 4;

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw || "{}");
    return typeof v === "object" && v && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function confirmLabel(name: string, args: Record<string, unknown>): string {
  if (name === "quit_app") return `cerrar ${args.name || "la app"}`;
  if (name === "run_shell") return `ejecutar: ${String(args.command || "").slice(0, 60)}`;
  if (name === "desktop_action") return String(args.action || "acción del Mac");
  return name;
}

/**
 * Brain turn: GPT-5.5 plans → Agent tools execute → final spoken reply.
 * Never claims success without tool results.
 */
export async function runBrainTurn(
  config: MoriConfig,
  userText: string,
  history: ChatMessage[],
  opts?: {
    signal?: AbortSignal;
    /** If set, skip confirm and execute this tool first (after user said sí) */
    forceTool?: PendingToolConfirm;
  },
): Promise<BrainTurnResult> {
  const provider = getAiProvider();
  const optimized = await buildOptimizedContext(config, userText, history);
  const liveAgent = await gatherLiveAgentContext().catch(() => "");
  const liveBlock = [optimized.contextBlock, liveAgent].filter(Boolean).join("\n\n");

  const tools = toOpenAiTools();
  const messages: ChatTurn[] = [
    {
      role: "system",
      content: `${buildSystemPrompt(config, liveBlock, liveAgent)}

HERRAMIENTAS (Agent):
- Para CUALQUIER acción en el Mac usa tools (open_app_or_url, type_in_app, read_browser, clipboard_*, desktop_action, create_reminder…).
- NUNCA digas “listo / ya está / lo abrí / lo pegué” sin haber recibido un tool result ok en ESTE turno.
- type_in_app: pressEnter=false por defecto. Solo pressEnter=true si el usuario dijo manda/envía/enviar.
- Si el usuario dice “copia lo seleccionado”, usa desktop_action copy y luego clipboard_get o type_in_app.
- Si pide leer Safari/página, usa read_browser con browser="Safari" (u otro).
- Si pide actualizar apps/programas/actualizaciones: desktop_action update_apps (abre Software Update + App Store y resume Homebrew). Para “actualiza brew”: brew_upgrade.
- CRÍTICO: Responde SOLO en español. Nunca en inglés. 1–3 frases cortas.`,
    },
    ...toChatTurns(optimized.messages),
  ];

  // Ensure latest user text is present
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user" || last.content !== userText) {
    messages.push({ role: "user", content: userText });
  }

  const toolSummaries: string[] = [];

  if (opts?.forceTool) {
    const r = await executeTool(opts.forceTool.tool, opts.forceTool.args);
    toolSummaries.push(
      `${opts.forceTool.tool}: ${r.isError ? "ERROR" : "OK"} — ${r.content.slice(0, 120)}`,
    );
    messages.push({
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "forced_1",
          type: "function",
          function: {
            name: opts.forceTool.tool,
            arguments: JSON.stringify(opts.forceTool.args),
          },
        },
      ],
    });
    messages.push({
      role: "tool",
      tool_call_id: "forced_1",
      content: r.content,
    });
  }

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const resp = await provider.chat(config, {
      task: "brain",
      maxTokens: 900,
      signal: opts?.signal,
      messages,
      tools,
      toolChoice: "auto",
    });

    if (!resp.toolCalls?.length) {
      return {
        text:
          resp.text ||
          (toolSummaries.length
            ? "Listo."
            : "Dime qué necesitas del Mac (abre, escribe, lee, pega…)."),
        toolSummaries,
      };
    }

    // Confirm gate: first risky tool stops the loop for user yes/no
    for (const tc of resp.toolCalls) {
      const args = parseArgs(tc.function.arguments);
      if (toolRequiresConfirm(tc.function.name, args)) {
        return {
          text: `¿Seguro que quieres ${confirmLabel(tc.function.name, args)}? Di sí o no.`,
          pendingConfirm: {
            tool: tc.function.name,
            args,
            label: confirmLabel(tc.function.name, args),
          },
          toolSummaries,
        };
      }
    }

    // Append assistant tool_calls message
    messages.push({
      role: "assistant",
      content: resp.text || null,
      tool_calls: resp.toolCalls,
    });

    for (const tc of resp.toolCalls) {
      const args = parseArgs(tc.function.arguments);
      const result = await executeTool(tc.function.name, args);
      toolSummaries.push(
        `${tc.function.name}: ${result.isError ? "ERROR" : "OK"} — ${result.content.slice(0, 160)}`,
      );
      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: result.content,
      });
    }
  }

  // Final speak after max rounds
  const final = await provider.chat(config, {
    task: "brain_fast",
    maxTokens: 200,
    signal: opts?.signal,
    messages: [
      ...messages,
      {
        role: "user",
        content:
          "Resume en 1–2 frases en español qué hiciste con las tools (solo hechos confirmados).",
      },
    ],
  });

  return {
    text: final.text || toolSummaries.join("; ") || "Hecho.",
    toolSummaries,
  };
}

/** Execute a previously pending confirm tool, then one Brain wrap-up. */
export async function runConfirmedTool(
  config: MoriConfig,
  pending: PendingToolConfirm,
  history: ChatMessage[],
  signal?: AbortSignal,
): Promise<BrainTurnResult> {
  return runBrainTurn(
    config,
    `Confirmo: ${pending.label}`,
    history,
    { signal, forceTool: pending },
  );
}

export type { ToolCall };
