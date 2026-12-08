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

/** Strip markdown / noise so spoken replies sound natural. */
export function toSpokenText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // Never coach wake phrases out loud (“Di Noe activa…”, “Pulsa Activar…”)
    .replace(
      /[^.!?\n]*(?:\bdi\b|\bdice\b|\bdiga\b|\bsay\b|\bpulsa\b|\bpress\b)[^.!?\n]*(?:\bactiv(?:a|ar|ate|e)?\b|\bdespiert\w*|\bwake\b)[^.!?\n]*[.!?]?/gi,
      " ",
    )
    .replace(
      /[^.!?\n]*(?:para despertarme|cuando me necesites|pulsa activar)[^.!?\n]*[.!?]?/gi,
      " ",
    )
    .replace(/[*_#~>|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
}
