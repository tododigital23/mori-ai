type Props = {
  listening: boolean;
  active: boolean;
  assistantName: string;
  autoListen: boolean;
  localVoicePath?: string;
  ttsProvider?: string;
  onToggleAuto: () => void;
  onToggleActive: () => void;
  onDictate: () => void;
};

export function VoiceControls({
  listening,
  active,
  assistantName,
  autoListen,
  localVoicePath,
  ttsProvider,
  onToggleAuto,
  onToggleActive,
  onDictate,
}: Props) {
  const voiceLabel = localVoicePath
    ? `✓ Voz subida: ${localVoicePath.split("/").pop()} · clon local`
    : ttsProvider === "openai"
      ? "Voz: OpenAI"
      : "Voz: local (sin archivo)";

  return (
    <div className="flex w-full flex-col gap-2">
      <div
        className="rounded-xl px-3 py-2 text-center text-xs leading-relaxed"
        style={{
          border: "1px solid var(--mori-border)",
          color: active
            ? listening
              ? "var(--mori-teal)"
              : "var(--mori-cyan)"
            : "var(--mori-muted)",
          background: active ? "rgba(61,255,197,0.08)" : "rgba(255,255,255,0.03)",
        }}
      >
        {active
          ? listening
            ? `${assistantName} activa · te escucha`
            : `${assistantName} activa`
          : `${assistantName} DESACTIVADA · di “${assistantName} activate”`}
      </div>
      <div
        className="rounded-lg px-2 py-1.5 text-center text-[10px]"
        style={{
          border: "1px solid var(--mori-border)",
          color: localVoicePath ? "var(--mori-teal)" : "var(--mori-muted)",
        }}
      >
        {voiceLabel}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="mori-btn mori-btn-primary flex-1" type="button" onClick={onToggleActive}>
          {active ? "Desactivar" : "Activar"}
        </button>
        <button className="mori-btn flex-1" type="button" onClick={onToggleAuto}>
          Mic: {autoListen ? "ON" : "OFF"}
        </button>
      </div>
      <button className="mori-btn w-full" type="button" onClick={onDictate}>
        Dictar → Cursor
      </button>
      <p className="text-[10px] leading-relaxed" style={{ color: "var(--mori-muted)" }}>
        Conversación continua · diccionario + corrección
        <br />
        “espera / olvídalo / continúa / para”
        <br />
        “abre Telegram” · “muévete a la derecha”
      </p>
    </div>
  );
}
