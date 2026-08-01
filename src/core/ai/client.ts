import type { ChatMessage, MoriConfig } from "../types";
import { buildSystemPrompt, DICTATION_SYSTEM_PROMPT } from "./personality";

export interface StreamHandlers {
  onToken: (token: string) => void;
  onDone?: (full: string) => void;
  onError?: (error: Error) => void;
  signal?: AbortSignal;
}

function assertKey(config: MoriConfig) {
  if (!config.apiKey?.trim()) {
    throw new Error("Configura tu API key de OpenAI en Ajustes.");
  }
}

/** Fast non-streaming reply — better for voice companion latency. */
export async function quickChat(
  config: MoriConfig,
  messages: ChatMessage[],
  memoryContext: string,
  liveContext = "",
  signal?: AbortSignal,
): Promise<string> {
  assertKey(config);

  const res = await fetch(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.5,
      max_tokens: 70,
      messages: [
        {
          role: "system",
          content: buildSystemPrompt(config, memoryContext, liveContext),
        },
        ...messages
          .filter((m) => m.role !== "system")
          .map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`LLM error ${res.status}: ${text || res.statusText}`);
  }

  const json = await res.json();
  return (json.choices?.[0]?.message?.content || "").trim();
}

export async function streamChat(
  config: MoriConfig,
  messages: ChatMessage[],
  memoryContext: string,
  handlers: StreamHandlers,
  liveContext = "",
): Promise<string> {
  // Prefer quick non-streaming for snappy spoken answers
  const full = await quickChat(
    config,
    messages,
    memoryContext,
    liveContext,
    handlers.signal,
  );
  if (full) handlers.onToken(full);
  handlers.onDone?.(full);
  return full;
}

export async function improveDictationPrompt(
  config: MoriConfig,
  rawSpeech: string,
  signal?: AbortSignal,
): Promise<string> {
  assertKey(config);

  const res = await fetch(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.4,
      messages: [
        { role: "system", content: DICTATION_SYSTEM_PROMPT },
        {
          role: "user",
          content: `Convierte esto en un prompt profesional para Cursor:\n\n${rawSpeech}`,
        },
      ],
    }),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Dictation LLM error ${res.status}: ${text || res.statusText}`);
  }

  const json = await res.json();
  return (json.choices?.[0]?.message?.content || "").trim();
}

export async function createEmbedding(
  config: MoriConfig,
  input: string,
): Promise<number[]> {
  assertKey(config);
  const res = await fetch(`${config.baseUrl.replace(/\/$/, "")}/embeddings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: "text-embedding-3-small",
      input,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Embedding error ${res.status}: ${text || res.statusText}`);
  }
  const json = await res.json();
  return json.data?.[0]?.embedding || [];
}
