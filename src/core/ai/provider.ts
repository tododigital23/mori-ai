import type { ChatMessage, MoriConfig } from "../types";
import { localAiProvider } from "./localProvider";
import { isGpt5Family, resolveModelForTask, type AiTask } from "./models";

export type ChatTurn =
  | { role: "system" | "user" | "assistant"; content: string }
  | {
      role: "assistant";
      content: string | null;
      tool_calls: ToolCall[];
    }
  | {
      role: "tool";
      tool_call_id: string;
      content: string;
    };

export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type OpenAiTool = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type ChatRequest = {
  task: AiTask;
  messages: ChatTurn[];
  /** Override model id (else registry + config.model for brain tasks) */
  model?: string;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh";
  signal?: AbortSignal;
  tools?: OpenAiTool[];
  toolChoice?: "auto" | "none" | "required";
};

export type ChatResult = {
  text: string;
  model: string;
  toolCalls?: ToolCall[];
  raw?: unknown;
};

export type TranscribeRequest = {
  blob: Blob;
  mime: string;
  language?: string;
  prompt?: string;
  signal?: AbortSignal;
};

export type VisionRequest = {
  pngBase64: string;
  instruction: string;
  signal?: AbortSignal;
};

/**
 * Abstraction over LLM providers — swap OpenAI later without touching App/voice.
 */
export interface AiProvider {
  readonly id: string;
  chat(config: MoriConfig, req: ChatRequest): Promise<ChatResult>;
  transcribe(config: MoriConfig, req: TranscribeRequest): Promise<string>;
  vision(config: MoriConfig, req: VisionRequest): Promise<string>;
  embed(config: MoriConfig, input: string): Promise<number[]>;
  createRealtimeClientSecret(
    config: MoriConfig,
    model?: string,
  ): Promise<{ value: string; expiresAt?: number }>;
}

function assertKey(config: MoriConfig) {
  if (!config.apiKey?.trim()) {
    throw new Error("Configura tu API key de OpenAI en Ajustes.");
  }
}

function base(config: MoriConfig) {
  return config.baseUrl.replace(/\/$/, "") || "https://api.openai.com/v1";
}

function pickBrainModel(config: MoriConfig, task: AiTask, override?: string) {
  if (override) return resolveModelForTask(task, override);
  if (task === "brain" || task === "brain_fast") {
    return resolveModelForTask(task, config.model || undefined);
  }
  return resolveModelForTask(task);
}

export class OpenAiProvider implements AiProvider {
  readonly id = "openai";

  async chat(config: MoriConfig, req: ChatRequest): Promise<ChatResult> {
    assertKey(config);
    const role = pickBrainModel(config, req.task, req.model);
    const body: Record<string, unknown> = {
      model: role.id,
      messages: req.messages,
    };

    const maxTokens = req.maxTokens ?? (req.task === "brain_fast" ? 120 : 900);

    const hasTools = Boolean(req.tools?.length);

    if (isGpt5Family(role.id) || role.family === "gpt5") {
      body.max_completion_tokens = maxTokens;
      // gpt-5.5 + function tools requires reasoning_effort "none" on chat/completions
      if (hasTools) {
        body.reasoning_effort = "none";
      } else {
        const effort = req.reasoningEffort ?? role.reasoningEffort;
        if (effort) body.reasoning_effort = effort;
      }
    } else {
      body.max_tokens = maxTokens;
      body.temperature = req.temperature ?? (req.task === "brain_fast" ? 0.25 : 0.4);
    }

    if (hasTools) {
      body.tools = req.tools;
      body.tool_choice = req.toolChoice || "auto";
    }

    const res = await fetch(`${base(config)}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: req.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`LLM error ${res.status}: ${text || res.statusText}`);
    }

    const json = await res.json();
    const msg = json.choices?.[0]?.message || {};
    const text = (msg.content || "").trim();
    const toolCalls: ToolCall[] | undefined = Array.isArray(msg.tool_calls)
      ? msg.tool_calls.map(
          (tc: {
            id?: string;
            type?: string;
            function?: { name?: string; arguments?: string };
          }) => ({
            id: String(tc.id || `call_${Math.random().toString(36).slice(2)}`),
            type: "function" as const,
            function: {
              name: String(tc.function?.name || ""),
              arguments: String(tc.function?.arguments || "{}"),
            },
          }),
        )
      : undefined;

    return {
      text,
      model: role.id,
      toolCalls: toolCalls?.filter((t) => t.function.name) || undefined,
      raw: json,
    };
  }

  async transcribe(config: MoriConfig, req: TranscribeRequest): Promise<string> {
    assertKey(config);
    // Prefer modern transcribe models (better Spanish) before classic Whisper
    const attempts = [
      resolveModelForTask("stt").id,
      "gpt-4o-transcribe",
      "gpt-4o-mini-transcribe",
      "whisper-1",
    ];
    const ext = req.mime.includes("mp4")
      ? "mp4"
      : req.mime.includes("wav")
        ? "wav"
        : "webm";

    let lastErr = "";
    for (const model of attempts) {
      const form = new FormData();
      form.append("file", req.blob, `speech.${ext}`);
      form.append("model", model);
      form.append("language", req.language || "es");
      form.append("temperature", "0");
      if (req.prompt) form.append("prompt", req.prompt);

      const res = await fetch(`${base(config)}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey}` },
        body: form,
        signal: req.signal,
      });
      if (res.ok) {
        const json = await res.json();
        return (json.text || "").trim();
      }
      lastErr = `${model} ${res.status}`;
    }
    throw new Error(`STT error: ${lastErr}`);
  }

  async vision(config: MoriConfig, req: VisionRequest): Promise<string> {
    assertKey(config);
    const role = resolveModelForTask("vision", config.model);
    const body: Record<string, unknown> = {
      model: role.id,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: req.instruction },
            {
              type: "image_url",
              image_url: {
                url: `data:image/png;base64,${req.pngBase64}`,
                detail: "high",
              },
            },
          ],
        },
      ],
    };
    if (role.family === "gpt5") {
      body.max_completion_tokens = 2500;
      body.reasoning_effort = "low";
    } else {
      body.max_tokens = 2500;
      body.temperature = 0;
    }

    const res = await fetch(`${base(config)}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: req.signal,
    });

    if (!res.ok) {
      if (role.id !== "gpt-4o") {
        return this.vision({ ...config, model: "gpt-4o" }, req);
      }
      const text = await res.text().catch(() => "");
      throw new Error(
        `No pude analizar la captura (API ${res.status}). ${text.slice(0, 120)}`,
      );
    }

    const json = await res.json();
    return (json.choices?.[0]?.message?.content || "").trim();
  }

  async embed(config: MoriConfig, input: string): Promise<number[]> {
    assertKey(config);
    const model = resolveModelForTask("embed").id;
    const res = await fetch(`${base(config)}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({ model, input }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Embedding error ${res.status}: ${text || res.statusText}`);
    }
    const json = await res.json();
    return json.data?.[0]?.embedding || [];
  }

  async createRealtimeClientSecret(
    config: MoriConfig,
    model?: string,
  ): Promise<{ value: string; expiresAt?: number }> {
    assertKey(config);
    const realtimeModel = resolveModelForTask("realtime", model).id;
    const res = await fetch(`${base(config)}/realtime/client_secrets`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        session: {
          type: "realtime",
          model: realtimeModel,
        },
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Realtime session error ${res.status}: ${text.slice(0, 200)}`);
    }
    const json = await res.json();
    const value =
      json.value ||
      json.client_secret?.value ||
      json.client_secret ||
      "";
    if (!value) throw new Error("Realtime: client secret vacío");
    return {
      value: String(value),
      expiresAt: json.expires_at || json.client_secret?.expires_at,
    };
  }
}

let activeProvider: AiProvider = new OpenAiProvider();

export function getAiProvider(): AiProvider {
  return activeProvider;
}

export function setAiProvider(provider: AiProvider) {
  activeProvider = provider;
}

/**
 * Local LLM first (Ollama); if it is down and an API key exists, use OpenAI.
 * Log root cause: companion.brain.err "No conecto con el LLM local" killed avatar.
 */
class HybridAiProvider implements AiProvider {
  readonly id = "hybrid";
  private cloud = new OpenAiProvider();

  async chat(config: MoriConfig, req: ChatRequest): Promise<ChatResult> {
    try {
      return await localAiProvider.chat(config, req);
    } catch (err) {
      if (!(config.apiKey || "").trim()) throw err;
      return this.cloud.chat(config, req);
    }
  }

  async transcribe(config: MoriConfig, req: TranscribeRequest): Promise<string> {
    return localAiProvider.transcribe(config, req);
  }

  async vision(config: MoriConfig, req: VisionRequest): Promise<string> {
    try {
      return await localAiProvider.vision(config, req);
    } catch {
      return this.cloud.vision(config, req);
    }
  }

  async embed(config: MoriConfig, input: string): Promise<number[]> {
    try {
      const v = await localAiProvider.embed(config, input);
      if (v.length) return v;
    } catch {
      // fall through
    }
    return this.cloud.embed(config, input);
  }

  createRealtimeClientSecret(config: MoriConfig, model?: string) {
    return this.cloud.createRealtimeClientSecret(config, model);
  }
}

const hybridAiProvider = new HybridAiProvider();

/** Sync provider from MORI settings (local Xiaozhi-style vs OpenAI cloud). */
export function syncAiProvider(config: MoriConfig) {
  if (config.voiceBackend === "local") {
    // With API key → hybrid (Ollama if up, else OpenAI). Without key → local only.
    setAiProvider(
      (config.apiKey || "").trim() ? hybridAiProvider : localAiProvider,
    );
  } else {
    setAiProvider(new OpenAiProvider());
  }
}

export function toChatTurns(messages: ChatMessage[]): ChatTurn[] {
  return messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));
}
