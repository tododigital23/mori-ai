import type { ChatMessage, MoriConfig } from "../types";
import { buildOptimizedContext } from "./context";
import { buildSystemPrompt, DICTATION_SYSTEM_PROMPT } from "./personality";
import { getAiProvider, toChatTurns } from "./provider";

export interface StreamHandlers {
  onToken: (token: string) => void;
  onDone?: (full: string) => void;
  onError?: (error: Error) => void;
  signal?: AbortSignal;
}

/** Fast non-streaming reply — GPT-5.5 brain via AI Provider. */
export async function quickChat(
  config: MoriConfig,
  messages: ChatMessage[],
  memoryContext: string,
  liveContext = "",
  signal?: AbortSignal,
): Promise<string> {
  const provider = getAiProvider();
  const contextBits = [memoryContext, liveContext].filter(Boolean).join("\n\n");
  const result = await provider.chat(config, {
    task: "brain_fast",
    maxTokens: 120,
    signal,
    messages: [
      {
        role: "system",
        content: buildSystemPrompt(config, contextBits, ""),
      },
      ...toChatTurns(messages),
    ],
  });
  return result.text;
}

/**
 * Preferred voice/chat path: optimized context + GPT-5.5.
 * Does NOT send the full history — only recent turns + related memory.
 */
export async function smartChat(
  config: MoriConfig,
  userText: string,
  history: ChatMessage[],
  handlers?: StreamHandlers,
): Promise<string> {
  const optimized = await buildOptimizedContext(config, userText, history);
  const provider = getAiProvider();
  const result = await provider.chat(config, {
    task: "brain",
    maxTokens: 900,
    signal: handlers?.signal,
    messages: [
      {
        role: "system",
        content: buildSystemPrompt(config, optimized.contextBlock, ""),
      },
      ...toChatTurns(optimized.messages),
    ],
  });
  if (result.text) handlers?.onToken(result.text);
  handlers?.onDone?.(result.text);
  return result.text;
}

export async function streamChat(
  config: MoriConfig,
  messages: ChatMessage[],
  memoryContext: string,
  handlers: StreamHandlers,
  liveContext = "",
): Promise<string> {
  // Prefer smart path when we have a latest user turn
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  if (lastUser?.content) {
    try {
      return await smartChat(config, lastUser.content, messages, handlers);
    } catch {
      // fall through
    }
  }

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
  const provider = getAiProvider();
  const result = await provider.chat(config, {
    task: "brain",
    maxTokens: 500,
    signal,
    messages: [
      { role: "system", content: DICTATION_SYSTEM_PROMPT },
      {
        role: "user",
        content: `Convierte esto en un prompt profesional para Cursor:\n\n${rawSpeech}`,
      },
    ],
  });
  return result.text;
}

/** OCR / read visible UI text from a PNG screenshot (base64, no data: prefix). */
export async function extractTextFromScreenImage(
  config: MoriConfig,
  pngBase64: string,
  hint = "",
  signal?: AbortSignal,
): Promise<string> {
  const instruction = [
    "Eres OCR de escritorio macOS. En la imagen hay ventanas (navegador, editor, chats…).",
    "Extrae TODO el texto visible del contenido principal (títulos, resultados de búsqueda, párrafos, enlaces).",
    "Ignora: dock, barra de menús, reloj, avatar flotante MORI, ventanas minúsculas.",
    "NO digas que no hay texto si se ve un navegador o documento con palabras.",
    "Devuelve SOLO el texto extraído, mismo idioma, con saltos de línea.",
    "Solo si la imagen está en negro o vacía responde exactamente: (sin texto legible)",
    hint ? `Pista del usuario: ${hint}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return getAiProvider().vision(config, {
    pngBase64,
    instruction,
    signal,
  });
}

export async function createEmbedding(
  config: MoriConfig,
  input: string,
): Promise<number[]> {
  return getAiProvider().embed(config, input);
}
