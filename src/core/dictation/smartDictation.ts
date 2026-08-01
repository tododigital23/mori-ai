import { invoke } from "@tauri-apps/api/core";
import { improveDictationPrompt } from "../ai/client";
import type { MoriConfig } from "../types";
import { VoiceEngine } from "../voice/engine";

export type DictationCallbacks = {
  onState?: (state: "listening" | "thinking" | "typing" | "done" | "error") => void;
  onRaw?: (text: string) => void;
  onImproved?: (text: string) => void;
  onError?: (error: Error) => void;
  onAmplitude?: (value: number) => void;
};

export async function runSmartDictation(
  config: MoriConfig,
  callbacks: DictationCallbacks = {},
): Promise<string> {
  const engine = new VoiceEngine();

  return new Promise((resolve, reject) => {
    let settled = false;

    callbacks.onState?.("listening");

    engine.setListeners({
      onAmplitude: callbacks.onAmplitude,
      onTranscript: async (raw) => {
        if (settled) return;
        try {
          callbacks.onRaw?.(raw);
          callbacks.onState?.("thinking");
          const improved = await improveDictationPrompt(config, raw);
          callbacks.onImproved?.(improved);
          callbacks.onState?.("typing");
          await invoke("type_text", { text: improved });
          callbacks.onState?.("done");
          settled = true;
          resolve(improved);
        } catch (err) {
          settled = true;
          callbacks.onState?.("error");
          callbacks.onError?.(err as Error);
          reject(err);
        }
      },
      onError: (err) => {
        if (settled) return;
        settled = true;
        callbacks.onState?.("error");
        callbacks.onError?.(err);
        reject(err);
      },
    });

    void engine.startListening(config, false);
  });
}

export async function dictateFromText(
  config: MoriConfig,
  rawSpeech: string,
  callbacks: DictationCallbacks = {},
): Promise<string> {
  callbacks.onState?.("thinking");
  callbacks.onRaw?.(rawSpeech);
  const improved = await improveDictationPrompt(config, rawSpeech);
  callbacks.onImproved?.(improved);
  callbacks.onState?.("typing");
  await invoke("type_text", { text: improved });
  callbacks.onState?.("done");
  return improved;
}
