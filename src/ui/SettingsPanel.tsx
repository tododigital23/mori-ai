import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getLiveLocation } from "../core/info/location";
import type { MoriConfig, OverlayMode, TtsProvider } from "../core/types";
import { DEFAULT_VOICE_SOURCE } from "../core/types";

type Props = {
  config: MoriConfig;
  onChange: (patch: Partial<MoriConfig>) => void;
  onSave: () => void;
  onApplyOverlay: () => void;
  onNotify?: (title: string, body: string, level?: "info" | "success" | "error") => void;
};

export function SettingsPanel({
  config,
  onChange,
  onSave,
  onApplyOverlay,
  onNotify,
}: Props) {
  const [importing, setImporting] = useState(false);
  const [sourcePath, setSourcePath] = useState(
    config.localVoicePath || DEFAULT_VOICE_SOURCE,
  );
  const [axOk, setAxOk] = useState<boolean | null>(null);
  const [locLabel, setLocLabel] = useState<string>("");

  useEffect(() => {
    void invoke<boolean>("check_accessibility")
      .then(setAxOk)
      .catch(() => setAxOk(false));
    if (config.useLiveLocation) {
      void getLiveLocation(false).then((l) => setLocLabel(l?.label || ""));
    }
  }, [config.useLiveLocation]);

  async function importVoice(path = sourcePath) {
    setImporting(true);
    try {
      const dest = await invoke<string>("import_voice_file", { sourcePath: path });
      onChange({
        localVoicePath: dest,
        ttsProvider: "local",
        customVoiceName: config.customVoiceName || "Noelia",
      });
      onNotify?.(
        "Voz local",
        `Cargada: ${dest.split("/").pop()}. Motor = Local. Pulsa Guardar.`,
        "success",
      );
    } catch (err) {
      onNotify?.("Voz", (err as Error).message, "error");
    } finally {
      setImporting(false);
    }
  }

  async function previewVoice() {
    try {
      const path =
        config.localVoicePath ||
        (await invoke<string>("get_local_voice_path")) ||
        sourcePath;
      if (!path) {
        onNotify?.("Voz", "No hay audio cargado", "error");
        return;
      }
      const audio = new Audio(convertFileSrc(path));
      await audio.play();
    } catch (err) {
      onNotify?.("Voz", (err as Error).message, "error");
    }
  }

  return (
    <div className="space-y-4 overflow-y-auto pr-1" style={{ maxHeight: "100%" }}>
      <Field label="Tu nombre">
        <input
          className="mori-input"
          value={config.userName}
          onChange={(e) => onChange({ userName: e.target.value })}
        />
      </Field>

      <Field label="Nombre del asistente">
        <input
          className="mori-input"
          value={config.assistantName || "Mori"}
          onChange={(e) => onChange({ assistantName: e.target.value })}
          placeholder="Mori, Luna, Noelia…"
        />
      </Field>
      <p className="text-xs" style={{ color: "var(--mori-muted)" }}>
        Comandos: “hola {config.assistantName || "Mori"}” / “adiós{" "}
        {config.assistantName || "Mori"}”. También: “te llamas Luna”.
      </p>

      <Field label="Ciudad fallback (si no hay GPS)">
        <input
          className="mori-input"
          value={config.city}
          onChange={(e) => onChange({ city: e.target.value })}
          placeholder="Toledo…"
        />
      </Field>

      <div
        className="space-y-3 rounded-2xl p-4"
        style={{ border: "1px solid var(--mori-border)" }}
      >
        <div
          className="text-xs tracking-[0.14em] uppercase"
          style={{ color: "var(--mori-cyan)", fontFamily: "var(--mori-font-display)" }}
        >
          Ubicación y permisos del Mac
        </div>
        <label className="flex items-center gap-3 text-sm" style={{ color: "var(--mori-muted)" }}>
          <input
            type="checkbox"
            checked={config.useLiveLocation !== false}
            onChange={(e) => onChange({ useLiveLocation: e.target.checked })}
          />
          Usar ubicación en vivo (GPS) para clima y “dónde estoy”
        </label>
        {locLabel && (
          <p className="text-xs" style={{ color: "var(--mori-teal)" }}>
            Ahora: {locLabel}
          </p>
        )}
        <p className="text-xs" style={{ color: "var(--mori-muted)" }}>
          Accesibilidad:{" "}
          {axOk === null ? "…" : axOk ? "OK" : "FALTA — sin esto no controla el teclado"}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            className="mori-btn"
            type="button"
            onClick={() => {
              void getLiveLocation(true).then((l) => {
                setLocLabel(l?.label || "sin permiso");
                if (!l) {
                  void invoke("open_privacy_settings", { pane: "location" });
                  onNotify?.(
                    "Ubicación",
                    "Concede ubicación a MORI AI en Privacidad del Mac.",
                    "info",
                  );
                }
              });
            }}
          >
            Probar ubicación
          </button>
          <button
            className="mori-btn"
            type="button"
            onClick={() => {
              void invoke("request_accessibility").then((ok) => {
                setAxOk(Boolean(ok));
                onNotify?.(
                  "Accesibilidad",
                  ok
                    ? "Accesibilidad concedida."
                    : "Activa MORI AI en la lista y vuelve.",
                  ok ? "success" : "info",
                );
              });
            }}
          >
            Accesibilidad
          </button>
          <button
            className="mori-btn"
            type="button"
            onClick={() => void invoke("open_privacy_settings", { pane: "automation" })}
          >
            Automatización
          </button>
          <button
            className="mori-btn"
            type="button"
            onClick={() => void invoke("open_privacy_settings", { pane: "screen" })}
          >
            Grabación pantalla
          </button>
        </div>
        <p className="text-[11px] leading-relaxed" style={{ color: "var(--mori-muted)" }}>
          Voz: “activa la ubicación”, “dónde estoy”, “abre los permisos”, “sube el volumen”,
          “captura de pantalla”, “bloquea la pantalla”.
        </p>
      </div>

      <Field label="OpenAI API Key (solo para escucharte / chat)">
        <input
          className="mori-input"
          type="password"
          value={config.apiKey}
          onChange={(e) => onChange({ apiKey: e.target.value })}
          placeholder="sk-..."
        />
      </Field>

      <div
        className="space-y-3 rounded-2xl p-4"
        style={{ border: "1px solid var(--mori-border)" }}
      >
        <div
          className="text-xs tracking-[0.14em] uppercase"
          style={{ color: "var(--mori-cyan)", fontFamily: "var(--mori-font-display)" }}
        >
          Tu voz (archivo local · sin API)
        </div>
        <p className="text-xs leading-relaxed" style={{ color: "var(--mori-muted)" }}>
          Sube tu MP3: se guarda en ~/.mori/voices/custom.mp3 y se usa como referencia para
          clonar la voz en local (XTTS). Si el clon tarda, el primer arranque carga el modelo.
        </p>

        <Field label="Ruta del audio">
          <input
            className="mori-input"
            value={sourcePath}
            onChange={(e) => setSourcePath(e.target.value)}
          />
        </Field>

        <Field label="Nombre de la voz">
          <input
            className="mori-input"
            value={config.customVoiceName}
            onChange={(e) => onChange({ customVoiceName: e.target.value })}
          />
        </Field>

        <Field label="Voz local neural (si motor = Local)">
          <select
            className="mori-input"
            value={config.localTtsVoice}
            onChange={(e) => onChange({ localTtsVoice: e.target.value })}
          >
            <option value="es-ES-XimenaNeural">Ximena (España · natural)</option>
            <option value="es-ES-ElviraNeural">Elvira (España)</option>
            <option value="es-MX-DaliaNeural">Dalia (México · natural)</option>
            <option value="es-MX-CarlotaNeural">Carlota (México)</option>
            <option value="es-AR-ElenaNeural">Elena (Argentina)</option>
          </select>
        </Field>

        <div className="flex flex-wrap gap-2">
          <button
            className="mori-btn mori-btn-primary"
            type="button"
            disabled={importing}
            onClick={() => void importVoice()}
          >
            {importing ? "Cargando…" : "Cargar audio"}
          </button>
          <button className="mori-btn" type="button" onClick={() => void previewVoice()}>
            Escuchar mi audio
          </button>
          <label className="mori-btn cursor-pointer">
            Elegir archivo
            <input
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                // Tauri file input may not give absolute path in all cases;
                // prefer the known Downloads path or typed path.
                const name = file.name;
                if (name.includes("noelia") || name.includes("voice_preview")) {
                  setSourcePath(DEFAULT_VOICE_SOURCE);
                  void importVoice(DEFAULT_VOICE_SOURCE);
                } else {
                  onNotify?.(
                    "Voz",
                    "Pega la ruta completa del MP3 arriba y pulsa Cargar audio.",
                    "info",
                  );
                }
              }}
            />
          </label>
        </div>

        {config.localVoicePath && (
          <div className="text-xs" style={{ color: "var(--mori-teal)" }}>
            Activa: {config.localVoicePath}
          </div>
        )}

        <Field label="Motor al hablar">
          <select
            className="mori-input"
            value={config.ttsProvider}
            onChange={(e) => onChange({ ttsProvider: e.target.value as TtsProvider })}
          >
            <option value="openai">OpenAI (más natural · recomendado)</option>
            <option value="local">Local neural (Ximena · más clara)</option>
            <option value="elevenlabs">ElevenLabs (opcional)</option>
          </select>
        </Field>
        <p className="text-[11px]" style={{ color: "var(--mori-muted)" }}>
          Para que te entienda bien: habla frases completas y espera un segundo al terminar.
          Motor OpenAI = voz más natural si tienes API key.
        </p>
      </div>

      <Field label="Modelo chat">
        <input
          className="mori-input"
          value={config.model}
          onChange={(e) => onChange({ model: e.target.value })}
        />
      </Field>

      <Field label="Modo overlay">
        <select
          className="mori-input"
          value={config.overlayMode}
          onChange={(e) => onChange({ overlayMode: e.target.value as OverlayMode })}
        >
          <option value="floating">Flotante</option>
          <option value="corner">Esquina</option>
          <option value="window">Solo ventana</option>
          <option value="secondary">Monitor lateral</option>
        </select>
      </Field>

      <label className="flex items-center gap-3 text-sm" style={{ color: "var(--mori-muted)" }}>
        <input
          type="checkbox"
          checked={config.speakReplies}
          onChange={(e) => onChange({ speakReplies: e.target.checked })}
        />
        Hablar respuestas
      </label>

      <label className="flex items-center gap-3 text-sm" style={{ color: "var(--mori-muted)" }}>
        <input
          type="checkbox"
          checked={config.autoListen}
          onChange={(e) => onChange({ autoListen: e.target.checked })}
        />
        Escucha automática
      </label>

      <div
        className="space-y-3 rounded-2xl p-4"
        style={{ border: "1px solid var(--mori-border)" }}
      >
        <div
          className="text-xs tracking-[0.14em] uppercase"
          style={{ color: "var(--mori-cyan)", fontFamily: "var(--mori-font-display)" }}
        >
          Diccionario de voz
        </div>
        <p className="text-xs leading-relaxed" style={{ color: "var(--mori-muted)" }}>
          Términos técnicos y nombres propios. Si el reconocimiento escribe algo parecido
          (Envi→Emby, reseler→reseller), se corrige solo. Una palabra por línea.
        </p>
        <Field label="Palabras (una por línea)">
          <textarea
            className="mori-input min-h-[120px] font-mono text-xs"
            value={(config.voiceDictionary || []).join("\n")}
            onChange={(e) =>
              onChange({
                voiceDictionary: e.target.value
                  .split("\n")
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
            placeholder={"Web-Adapte\nEmby\nDocker\nVPS"}
          />
        </Field>
        <label className="flex items-center gap-3 text-sm" style={{ color: "var(--mori-muted)" }}>
          <input
            type="checkbox"
            checked={Boolean(config.voiceLlmPolish)}
            onChange={(e) => onChange({ voiceLlmPolish: e.target.checked })}
          />
          Corrección LLM extra (más precisa, más lenta)
        </label>
        <Field label="Umbral de confirmación (0.7–1.0)">
          <input
            className="mori-input"
            type="number"
            min={0.7}
            max={1}
            step={0.05}
            value={config.voiceConfirmThreshold ?? 0.9}
            onChange={(e) =>
              onChange({
                voiceConfirmThreshold: Math.min(
                  1,
                  Math.max(0.7, Number(e.target.value) || 0.9),
                ),
              })
            }
          />
        </Field>
        <p className="text-[11px]" style={{ color: "var(--mori-muted)" }}>
          Por debajo del umbral en acciones importantes, pregunta antes de ejecutar
          (ej. ¿Emby o Envi?).
        </p>
      </div>

      <div className="flex flex-wrap gap-2 pt-2">
        <button className="mori-btn mori-btn-primary" type="button" onClick={onSave}>
          Guardar
        </button>
        <button className="mori-btn" type="button" onClick={onApplyOverlay}>
          Aplicar overlay
        </button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mori-label">{label}</span>
      {children}
    </label>
  );
}
