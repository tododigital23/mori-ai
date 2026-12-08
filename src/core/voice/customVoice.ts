import type { MoriConfig } from "../types";

/** Clone a voice in ElevenLabs from recorded/uploaded samples. */
export async function cloneVoiceWithElevenLabs(
  apiKey: string,
  name: string,
  samples: Blob[],
): Promise<string> {
  if (!apiKey.trim()) {
    throw new Error("Añade tu API key de ElevenLabs en Ajustes.");
  }
  if (!samples.length) {
    throw new Error("Necesito al menos una muestra de voz (10–30 segundos).");
  }

  const form = new FormData();
  form.append("name", name || "MORI voz personal");
  form.append(
    "description",
    "Voz clonada para MORI AI desde grabaciones del usuario",
  );
  samples.forEach((blob, i) => {
    const ext = blob.type.includes("wav") ? "wav" : "webm";
    form.append("files", blob, `sample-${i}.${ext}`);
  });

  const res = await fetch("https://api.elevenlabs.io/v1/voices/add", {
    method: "POST",
    headers: { "xi-api-key": apiKey },
    body: form,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`ElevenLabs clone error ${res.status}: ${text || res.statusText}`);
  }

  const json = await res.json();
  const voiceId = json.voice_id as string;
  if (!voiceId) throw new Error("ElevenLabs no devolvió voice_id");
  return voiceId;
}

export async function synthesizeElevenLabs(
  config: MoriConfig,
  text: string,
): Promise<ArrayBuffer> {
  if (!config.elevenLabsApiKey) {
    throw new Error("Falta API key de ElevenLabs");
  }
  if (!config.elevenLabsVoiceId) {
    throw new Error("Clona o pega un Voice ID de ElevenLabs en Ajustes");
  }

  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${config.elevenLabsVoiceId}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": config.elevenLabsApiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: text.slice(0, 4500),
        model_id: "eleven_multilingual_v2",
        voice_settings: {
          stability: 0.45,
          similarity_boost: 0.85,
          style: 0.35,
          use_speaker_boost: true,
        },
      }),
    },
  );

  if (!res.ok) {
    const err = await res.text().catch(() => "");
    throw new Error(`ElevenLabs TTS ${res.status}: ${err || res.statusText}`);
  }

  return res.arrayBuffer();
}

/**
 * True when text coaches how to wake the assistant (must never be spoken).
 * Catches “di Noe activa”, “noe activate”, “Pulsa Activar…”, etc.
 */
export function containsWakeCoaching(text: string): boolean {
  const t = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (!t.trim()) return false;

  if (
    /\b(para despertarme|cuando me necesites|boton activar|pulsa activar|press activar|hit activar)\b/.test(
      t,
    )
  ) {
    return true;
  }

  // Instruct verb → wake/activate phrase (same sentence / short span)
  if (
    /\b(di|diga|digas|dime|decir|dices|say|tell|pulsa|presiona|pressa|press|click|clic|toca|usa)\b[\s\S]{0,48}\b(activ(?:a|ar|ate|e)|despiert\w*|wake(?:\s*up)?)\b/.test(
      t,
    )
  ) {
    return true;
  }

  // Quoted / bare wake formula: “Noe activa”, 'activate', noe activate
  if (
    /["'«»]\s*[\w.-]{0,24}\s*(activ(?:a|ar|ate)|despiert\w*|wake(?:\s*up)?)\s*["'«»]/.test(
      t,
    ) ||
    /\b[\w.-]{2,24}\s+activate\b/.test(t) ||
    /\b(?:di|diga|dime|say)\s+[\w.-]{2,24}\s+activ(?:a|ar|ate)\b/.test(t)
  ) {
    return true;
  }

  return false;
}

/** Drop sentences that coach Activar / wake words; keep the rest. */
export function stripWakeCoaching(text: string): string {
  if (!text.trim()) return text;
  const parts = text.split(/(?<=[.!?…])\s+|\n+/);
  const kept = parts.filter((p) => p.trim() && !containsWakeCoaching(p));
  const joined = kept.join(" ").replace(/\s+/g, " ").trim();
  // If every sentence was coaching, stay silent
  if (!joined && containsWakeCoaching(text)) return "";
  // Whole blob still coaching (no sentence breaks)
  if (joined && containsWakeCoaching(joined)) return "";
  return joined;
}

/** Strip markdown / noise so spoken replies sound natural. */
export function toSpokenText(text: string): string {
  return stripWakeCoaching(
    text
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_#~>|-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  ).slice(0, 1200);
}
