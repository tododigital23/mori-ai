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
  if (typeof merged.useLiveLocation !== "boolean") {
    merged.useLiveLocation = true;
  }
  // Spanish-only voice replies
  merged.replyLanguage = "es";
  if (
    !merged.localTtsVoice ||
    /^en-/i.test(merged.localTtsVoice) ||
    merged.localTtsVoice === "en-US-JennyNeural" ||
    merged.localTtsVoice === "en-US-AriaNeural"
  ) {
    merged.localTtsVoice = "es-ES-XimenaNeural";
  }
  // Prefer Spain when user stored Guadalajara without country (avoid MX mix-up)
  if (
    merged.city &&
    /^guadalajara\s*$/i.test(merged.city.trim())
  ) {
    merged.city = "Guadalajara, Spain";
  }
  if (/guadalajara.*espa[nñ]a/i.test(merged.city || "")) {
    merged.city = "Guadalajara, Spain";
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
  // Privacy default: do not send free chat to the cloud unless opted in
  if (typeof merged.allowCloudChat !== "boolean") {
    merged.allowCloudChat = false;
  }
  if (merged.voiceBackend !== "cloud" && merged.voiceBackend !== "local") {
    // Prefer cloud brain when API key exists — Ollama-down was breaking avatar
    merged.voiceBackend = merged.apiKey ? "cloud" : "local";
  }
  // Heal stuck “local” + API key + no local STT: Ollama-down logged companion.brain.err
  // and made the island feel broken. Prefer cloud; user can switch back in Ajustes.
  if (
    merged.voiceBackend === "local" &&
    (merged.apiKey || "").trim() &&
    !(merged.localSttUrl || "").trim()
  ) {
    merged.voiceBackend = "cloud";
  }
  if (!merged.localLlmUrl) merged.localLlmUrl = DEFAULT_CONFIG.localLlmUrl;
  if (!merged.localLlmModel) merged.localLlmModel = DEFAULT_CONFIG.localLlmModel;
  if (typeof merged.localSttUrl !== "string") merged.localSttUrl = "";
  if (
    !merged.avatarStyle ||
    !["girl", "boy", "emoji", "orb", "robot", "custom"].includes(merged.avatarStyle)
  ) {
    // Legacy "soft" (drawn face) → girl emoji
    merged.avatarStyle =
      (merged.avatarStyle as string) === "soft"
        ? "girl"
        : DEFAULT_CONFIG.avatarStyle;
  }
  if (!merged.avatarEmoji) {
    merged.avatarEmoji =
      merged.avatarStyle === "boy"
        ? "👦"
        : merged.avatarStyle === "girl"
          ? "👩"
          : DEFAULT_CONFIG.avatarEmoji;
  }
  if (typeof merged.avatarImagePath !== "string") {
    merged.avatarImagePath = "";
  }
  // Migrate legacy chat models → GPT-5.5 brain
  if (
    !merged.model ||
    merged.model === "gpt-4o-mini" ||
    merged.model === "gpt-4o" ||
    merged.model === "gpt-4.1" ||
    merged.model === "gpt-4.1-mini"
  ) {
    merged.model = DEFAULT_CONFIG.model;
  }
  if (merged.voiceMode !== "pipeline" && merged.voiceMode !== "realtime") {
    merged.voiceMode = DEFAULT_CONFIG.voiceMode;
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
