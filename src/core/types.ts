export type MoriMode = "conversation" | "dictation" | "command";

export type AvatarState =
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "smile"
  | "surprise";

export type OverlayMode = "floating" | "corner" | "window" | "secondary";

/** Visual look of the floating companion (independent of AvatarState emotion). */
export type AvatarStyle = "girl" | "boy" | "emoji" | "orb" | "robot" | "custom";

export type ChatRole = "user" | "assistant" | "system";

/** local/file = sin API de voz (edge-tts / say). openai / elevenlabs opcionales. */
export type TtsProvider = "local" | "file" | "openai" | "elevenlabs";

/**
 * pipeline = VAD → STT → GPT-5.5 → TTS (actual).
 * realtime = OpenAI Realtime speech-to-speech (baja latencia).
 */
export type VoiceMode = "pipeline" | "realtime";

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  mode?: MoriMode;
  createdAt: string;
}

export interface MoriConfig {
  userName: string;
  /** Display / wake name of the assistant (e.g. Mori, Luna, Noelia). */
  assistantName: string;
  apiKey: string;
  baseUrl: string;
  /** Primary brain model (default gpt-5.5). */
  model: string;
  /** Voice conversation transport. */
  voiceMode: VoiceMode;
  voice: "alloy" | "echo" | "fable" | "onyx" | "nova" | "shimmer";
  ttsProvider: TtsProvider;
  /** edge-tts voice id, e.g. es-ES-ElviraNeural */
  localTtsVoice: string;
  /** Absolute path to imported custom.mp3 */
  localVoicePath: string;
  elevenLabsApiKey: string;
  elevenLabsVoiceId: string;
  customVoiceName: string;
  overlayMode: OverlayMode;
  /** Face / companion visual style. */
  avatarStyle: AvatarStyle;
  /** Main emoji when avatarStyle = "emoji" (state can still swap briefly). */
  avatarEmoji: string;
  /** Absolute path under ~/.mori/avatars when avatarStyle = "custom". */
  avatarImagePath: string;
  autoListen: boolean;
  speakReplies: boolean;
  dictationHotkey: string;
  pushToTalkHotkey: string;
  /** Voice command hotkey to toggle activate/deactivate */
  activateHotkey: string;
  projectPath: string;
  city: string;
  /** Prefer GPS for weather / “dónde estoy” when walking. */
  useLiveLocation: boolean;
  /** Spoken replies language (voice + weather/time facts). */
  replyLanguage: "en" | "es";
  onboardingComplete: boolean;
  continuousListen?: boolean;
  /**
   * Editable personal dictionary (one term per entry).
   * Fuzzy STT corrections map near-misses onto these words.
   */
  voiceDictionary: string[];
  /** Structured lexicon with aliases (advanced). */
  voiceLexicon?: Array<{ term: string; aliases: string[] }>;
  /** Ask before important actions when estimated confidence is below this (0–1). */
  voiceConfirmThreshold: number;
  /** Use a short LLM pass to repair technical names after Whisper. */
  voiceLlmPolish: boolean;
  /**
   * When false (default), free-form chat is not sent to the cloud.
   * Day commands, facts, and local TTS still work. Opt-in for Troko privacy posture.
   */
  allowCloudChat: boolean;
}

export const DEFAULT_CONFIG: MoriConfig = {
  userName: "",
  assistantName: "Mori",
  apiKey: "",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-5.5",
  /** Pipeline is the reliable default; Realtime is opt-in until stable on macOS. */
  voiceMode: "pipeline",
  voice: "nova",
  ttsProvider: "local",
  localTtsVoice: "es-ES-XimenaNeural",
  localVoicePath: "",
  elevenLabsApiKey: "",
  elevenLabsVoiceId: "",
  customVoiceName: "Noelia",
  overlayMode: "floating",
  avatarStyle: "girl",
  avatarEmoji: "👩",
  avatarImagePath: "",
  autoListen: true,
  speakReplies: true,
  dictationHotkey: "CommandOrControl+Shift+D",
  pushToTalkHotkey: "CommandOrControl+Shift+Space",
  activateHotkey: "CommandOrControl+Shift+A",
  projectPath: "",
  city: "",
  useLiveLocation: true,
  replyLanguage: "es",
  onboardingComplete: false,
  voiceDictionary: [
    "Web-Adapte",
    "Mori",
    "Cursor",
    "NetPlayer",
    "Emby",
    "CyberSprint",
    "P2P",
    "Docker",
    "VPS",
    "MySQL",
    "PostgreSQL",
    "Flutter",
    "Bootstrap",
    "SaaS",
  ],
  voiceConfirmThreshold: 0.82,
  /** Off by default — dictionary correction is instant; LLM polish adds latency. */
  voiceLlmPolish: false,
  /** Off by default — no silent cloud chat (Troko privacy). */
  allowCloudChat: false,
};

export interface MemoryItem {
  id: number;
  content: string;
  category: string;
  embedding?: number[] | null;
  importance: number;
  created_at: string;
}

export const DEFAULT_VOICE_SOURCE =
  "/Users/yankieflix-34xd/Downloads/CTBER/voice_preview_noelia.mp3";
