import { Store } from "@tauri-apps/plugin-store";
import { invoke } from "@tauri-apps/api/core";
import { DEFAULT_CONFIG, type MoriConfig } from "../types";

let storePromise: Promise<Store> | null = null;

async function getStore(): Promise<Store> {
  if (!storePromise) {
    storePromise = (async () => {
      try {
        await invoke("ensure_mori_dir");
      } catch {
        // ignore when running in browser preview
      }
      return Store.load("settings.json");
    })();
  }
  return storePromise;
}

function migrate(saved: Partial<MoriConfig> | undefined): MoriConfig {
  const merged: MoriConfig = { ...DEFAULT_CONFIG, ...saved };
  if (saved?.autoListen === undefined) {
    merged.autoListen = true;
  }
  // Natural voice: OpenAI when API key present (unless user forced elevenlabs)
  if (!saved?.ttsProvider || saved.ttsProvider === "elevenlabs") {
    if (merged.apiKey) merged.ttsProvider = "openai";
    else if (!saved?.elevenLabsApiKey || !saved?.elevenLabsVoiceId) {
      merged.ttsProvider = "local";
    }
  }
  if (
    !merged.localTtsVoice ||
    merged.localTtsVoice === "es-ES-ElviraNeural" ||
    merged.localTtsVoice === "es-ES-LuciaNeural"
  ) {
    merged.localTtsVoice = "es-ES-XimenaNeural";
  }
  if (typeof merged.useLiveLocation !== "boolean") {
    merged.useLiveLocation = true;
  }
  if (!Array.isArray(merged.voiceDictionary)) {
    merged.voiceDictionary = [...DEFAULT_CONFIG.voiceDictionary];
  }
  if (typeof merged.voiceConfirmThreshold !== "number") {
    merged.voiceConfirmThreshold = DEFAULT_CONFIG.voiceConfirmThreshold;
  }
  // Prefer speed: disable LLM polish unless user explicitly keeps it on in Ajustes
  if (typeof merged.voiceLlmPolish !== "boolean") {
    merged.voiceLlmPolish = false;
  }
  return merged;
}

export async function loadConfig(): Promise<MoriConfig> {
  try {
    const store = await getStore();
    const saved = await store.get<Partial<MoriConfig>>("config");
    return migrate(saved);
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export async function saveConfig(config: MoriConfig): Promise<void> {
  const store = await getStore();
  await store.set("config", config);
  await store.save();
}

export async function updateConfig(
  patch: Partial<MoriConfig>,
): Promise<MoriConfig> {
  const current = await loadConfig();
  const next = { ...current, ...patch };
  await saveConfig(next);
  return next;
}
