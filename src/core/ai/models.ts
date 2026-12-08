/**
 * Model registry — GPT-5.5 is the primary brain.
 * Swap ids here when OpenAI ships newer frontier models.
 */

export type AiTask =
  | "brain" // conversation, coding, decisions, planning
  | "brain_fast" // short voice replies / low latency
  | "vision" // screenshots / OCR / images
  | "stt" // speech → text
  | "tts" // text → speech
  | "realtime" // speech-to-speech conversation
  | "embed"; // memory embeddings

export type ModelRole = {
  id: string;
  label: string;
  provider: "openai";
  tasks: AiTask[];
  /** GPT-5+ often need max_completion_tokens + reasoning_effort */
  family: "gpt5" | "gpt4" | "audio" | "embed" | "realtime";
  reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh";
};

/** Single place to bump the frontier brain when OpenAI releases 5.6+ */
export const PRIMARY_BRAIN_MODEL = "gpt-5.5";

export const MODEL_REGISTRY: Record<string, ModelRole> = {
  "gpt-5.5": {
    id: "gpt-5.5",
    label: "GPT-5.5 (cerebro principal)",
    provider: "openai",
    tasks: ["brain", "brain_fast", "vision"],
    family: "gpt5",
    reasoningEffort: "medium",
  },
  "gpt-5.5-pro": {
    id: "gpt-5.5-pro",
    label: "GPT-5.5 Pro (máxima precisión)",
    provider: "openai",
    tasks: ["brain"],
    family: "gpt5",
    reasoningEffort: "high",
  },
  "gpt-4o": {
    id: "gpt-4o",
    label: "GPT-4o (visión / fallback)",
    provider: "openai",
    tasks: ["vision", "brain_fast"],
    family: "gpt4",
  },
  "gpt-4o-mini": {
    id: "gpt-4o-mini",
    label: "GPT-4o mini (rápido / barato)",
    provider: "openai",
    tasks: ["brain_fast"],
    family: "gpt4",
  },
  "gpt-4o-mini-transcribe": {
    id: "gpt-4o-mini-transcribe",
    label: "STT rápido",
    provider: "openai",
    tasks: ["stt"],
    family: "audio",
  },
  "whisper-1": {
    id: "whisper-1",
    label: "Whisper",
    provider: "openai",
    tasks: ["stt"],
    family: "audio",
  },
  "gpt-4o-transcribe": {
    id: "gpt-4o-transcribe",
    label: "STT preciso",
    provider: "openai",
    tasks: ["stt"],
    family: "audio",
  },
  "tts-1": {
    id: "tts-1",
    label: "TTS OpenAI",
    provider: "openai",
    tasks: ["tts"],
    family: "audio",
  },
  "gpt-realtime-2.1": {
    id: "gpt-realtime-2.1",
    label: "Realtime voz (baja latencia)",
    provider: "openai",
    tasks: ["realtime"],
    family: "realtime",
  },
  "text-embedding-3-small": {
    id: "text-embedding-3-small",
    label: "Embeddings memoria",
    provider: "openai",
    tasks: ["embed"],
    family: "embed",
  },
};

/** Default model id per task — override via MoriConfig where needed. */
export const DEFAULT_MODELS_BY_TASK: Record<AiTask, string> = {
  brain: PRIMARY_BRAIN_MODEL,
  brain_fast: PRIMARY_BRAIN_MODEL,
  vision: PRIMARY_BRAIN_MODEL, // gpt-5.5 accepts image input
  stt: "gpt-4o-mini-transcribe",
  tts: "tts-1",
  realtime: "gpt-realtime-2.1",
  embed: "text-embedding-3-small",
};

export function resolveModelForTask(
  task: AiTask,
  preferred?: string | null,
): ModelRole {
  const id = (preferred || DEFAULT_MODELS_BY_TASK[task]).trim();
  return (
    MODEL_REGISTRY[id] || {
      id,
      label: id,
      provider: "openai",
      tasks: [task],
      family: id.startsWith("gpt-5")
        ? "gpt5"
        : id.includes("realtime")
          ? "realtime"
          : id.includes("embed")
            ? "embed"
            : id.includes("tts") || id.includes("whisper") || id.includes("transcribe")
              ? "audio"
              : "gpt4",
      reasoningEffort: id.startsWith("gpt-5") ? "medium" : undefined,
    }
  );
}

export function chatModelChoices(): Array<{ id: string; label: string }> {
  return [
    MODEL_REGISTRY["gpt-5.5"],
    MODEL_REGISTRY["gpt-5.5-pro"],
    MODEL_REGISTRY["gpt-4o"],
    MODEL_REGISTRY["gpt-4o-mini"],
  ].map((m) => ({ id: m.id, label: m.label }));
}

export function isGpt5Family(modelId: string): boolean {
  return resolveModelForTask("brain", modelId).family === "gpt5";
}
