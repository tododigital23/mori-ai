/**
 * Local AI provider (Xiaozhi-style stack inside MORI):
 * - LLM: Ollama OpenAI-compatible API (or Xiaozhi OpenAI proxy URL)
 * - STT: handled in-app by NativeSpeech (not this provider) / optional HTTP STT
 * - TTS: existing local engine (edge / file)
 */

import type { MoriConfig } from "../types";
import type {
  AiProvider,
  ChatRequest,
  ChatResult,
  TranscribeRequest,
  VisionRequest,
} from "./provider";

function ollamaBase(config: MoriConfig) {
  return (
    (config.localLlmUrl || "http://127.0.0.1:11434").replace(/\/$/, "") ||
    "http://127.0.0.1:11434"
  );
}

function chatUrl(config: MoriConfig) {
  const b = ollamaBase(config);
  // Ollama OpenAI compat
  if (b.endsWith("/v1")) return `${b}/chat/completions`;
  return `${b}/v1/chat/completions`;
}

export class LocalAiProvider implements AiProvider {
  readonly id = "local";

  async chat(config: MoriConfig, req: ChatRequest): Promise<ChatResult> {
    const model = config.localLlmModel || "llama3.2";
    const messages = req.messages.map((m) => {
      if (m.role === "tool") {
        return { role: "user" as const, content: `[tool ${m.tool_call_id}] ${m.content}` };
      }
      if (m.role === "assistant" && "tool_calls" in m && m.tool_calls) {
        return {
          role: "assistant" as const,
          content: m.content || "",
        };
      }
      return {
        role: m.role as "system" | "user" | "assistant",
        content: typeof m.content === "string" ? m.content : "",
      };
    });

    const body: Record<string, unknown> = {
      model,
      messages,
      stream: false,
      temperature: req.temperature ?? 0.4,
    };
    // Ollama often ignores tools — still send if present for compatible proxies
    if (req.tools?.length) {
      body.tools = req.tools;
      body.tool_choice = req.toolChoice || "auto";
    }

    let res: Response;
    try {
      res = await fetch(chatUrl(config), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: req.signal,
      });
    } catch {
      throw new Error(
        "No conecto con el LLM local (Ollama/Xiaozhi). Arranca Ollama o el sidecar desde Ajustes → Voz local.",
      );
    }
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      throw new Error(`LLM local ${res.status}: ${t.slice(0, 180)}`);
    }
    const json = await res.json();
    const choice = json.choices?.[0];
    const text = (choice?.message?.content || json.response || "").trim();
    const toolCalls = choice?.message?.tool_calls;
    return {
      text,
      model,
      toolCalls: Array.isArray(toolCalls) ? toolCalls : undefined,
      raw: json,
    };
  }

  async transcribe(
    config: MoriConfig,
    req: TranscribeRequest,
  ): Promise<string> {
    const localUrl = (config.localSttUrl || "").trim();
    const form = new FormData();
    const ext = req.mime.includes("mp4")
      ? "mp4"
      : req.mime.includes("wav")
        ? "wav"
        : "webm";
    form.append("file", req.blob, `speech.${ext}`);
    form.append("model", "whisper-1");
    form.append("language", req.language || "es");

    // Prefer FunASR/Xiaozhi HTTP STT when configured
    if (localUrl) {
      const res = await fetch(localUrl.replace(/\/$/, ""), {
        method: "POST",
        body: form,
        signal: req.signal,
      });
      if (!res.ok) {
        const t = await res.text().catch(() => "");
        throw new Error(`STT local ${res.status}: ${t.slice(0, 160)}`);
      }
      const json = await res.json();
      return (json.text || "").trim();
    }

    // Reliable path: OpenAI Whisper if user has a key (LLM can stay local)
    const key = (config.apiKey || "").trim();
    if (key) {
      const base = (config.baseUrl || "https://api.openai.com/v1").replace(
        /\/$/,
        "",
      );
      const res = await fetch(`${base}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}` },
        body: form,
        signal: req.signal,
      });
      if (!res.ok) {
        const t = await res.text().catch(() => "");
        throw new Error(`STT ${res.status}: ${t.slice(0, 160)}`);
      }
      const json = await res.json();
      return (json.text || "").trim();
    }

    throw new Error(
      "Para escucharte: pon API key, o STT local (FunASR) en Ajustes → Voz local.",
    );
  }

  async vision(_config: MoriConfig, _req: VisionRequest): Promise<string> {
    throw new Error("Visión no disponible en modo local todavía.");
  }

  async embed(_config: MoriConfig, _input: string): Promise<number[]> {
    return [];
  }

  async createRealtimeClientSecret(): Promise<{ value: string }> {
    throw new Error("Realtime OpenAI no aplica en modo local.");
  }
}

export const localAiProvider = new LocalAiProvider();
