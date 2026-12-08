import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getLiveLocation, requestLocationAccess } from "../core/info/location";
import { chatModelChoices } from "../core/ai/models";
import type {
  AvatarStyle,
  MoriConfig,
  OverlayMode,
  TtsProvider,
  VoiceBackend,
  VoiceMode,
} from "../core/types";
import { DEFAULT_VOICE_SOURCE } from "../core/types";
import { MoriAvatar } from "../avatar/MoriAvatar";
import { nativeSpeechAvailable } from "../core/voice/nativeSpeech";

const AVATAR_PRESETS: Array<{ id: AvatarStyle; label: string; hint: string }> = [
  { id: "girl", label: "👩 Chica", hint: "Emoji mujer" },
  { id: "boy", label: "👦 Chico", hint: "Emoji chico" },
  { id: "emoji", label: "Emoji", hint: "Elige otro" },
  { id: "orb", label: "Orbe", hint: "Esfera" },
  { id: "robot", label: "Robot", hint: "Clásico" },
  { id: "custom", label: "Foto", hint: "Tu imagen" },
];

const EMOJI_PICKS = ["👩", "👦", "🧚", "👩‍💻", "🌙", "💜", "🌸", "🦊", "🐱", "✨", "💻", "🎧"];

type Props = {
  config: MoriConfig;
  onChange: (patch: Partial<MoriConfig>) => void;
  onSave: () => void;
  onApplyOverlay: () => void;
  onMinimizeToAvatar?: () => void;
  onNotify?: (title: string, body: string, level?: "info" | "success" | "error") => void;
};

export function SettingsPanel({
  config,
  onChange,
  onSave,
  onApplyOverlay,
  onMinimizeToAvatar,
  onNotify,
}: Props) {
  const [importing, setImporting] = useState(false);
  const [importingAvatar, setImportingAvatar] = useState(false);
  const [sourcePath, setSourcePath] = useState(
    config.localVoicePath || DEFAULT_VOICE_SOURCE,
  );
  const [avatarSource, setAvatarSource] = useState(config.avatarImagePath || "");
  const [axOk, setAxOk] = useState<boolean | null>(null);
  const [localNote, setLocalNote] = useState("");
  const [localBusy, setLocalBusy] = useState(false);
  const [locLabel, setLocLabel] = useState<string>("");
  const [locBusy, setLocBusy] = useState(false);
  const [locHint, setLocHint] = useState("");

  useEffect(() => {
    const probe = () => {
      void invoke<boolean>("check_accessibility")
        .then(setAxOk)
        .catch(() => setAxOk(false));
    };
    probe();
    const id = window.setInterval(probe, 2000);
    if (config.useLiveLocation) {
      void getLiveLocation(false).then((l) => setLocLabel(l?.label || ""));
    }
    return () => clearInterval(id);
  }, [config.useLiveLocation]);

  async function activateLiveLocation() {
    setLocBusy(true);
    setLocHint("Pidiendo permiso de ubicación…");
    onChange({ useLiveLocation: true });
    try {
      const result = await requestLocationAccess();
      if (result.ok && result.location) {
        setLocLabel(result.location.label);
        setLocHint(`Ubicación activa: ${result.location.label}`);
        onNotify?.(
          "Ubicación",
          `Listo — te ubico en ${result.location.label}`,
          "success",
        );
        onSave();
        return;
      }
      setLocLabel("");
      setLocHint(result.error || "Sin permiso");
      void invoke("open_privacy_settings", { pane: "location" }).catch(
        () => undefined,
      );
      onNotify?.(
        "Ubicación",
        result.error ||
          "Activa MORI AI en Ajustes del Sistema → Privacidad → Ubicación.",
        "info",
      );
    } finally {
      setLocBusy(false);
    }
  }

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

  async function importAvatar(path = avatarSource) {
    if (!path.trim()) {
      onNotify?.("Avatar", "Escribe la ruta de una imagen (PNG/JPG/WEBP/GIF)", "error");
      return;
    }
    setImportingAvatar(true);
    try {
      const dest = await invoke<string>("import_avatar_image", { sourcePath: path.trim() });
      onChange({
        avatarImagePath: dest,
        avatarStyle: "custom",
      });
      setAvatarSource(dest);
      onNotify?.(
        "Avatar",
        `Imagen lista: ${dest.split("/").pop()}. Pulsa Guardar.`,
        "success",
      );
    } catch (err) {
      onNotify?.("Avatar", (err as Error).message, "error");
    } finally {
      setImportingAvatar(false);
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
      {onMinimizeToAvatar && (
        <button
          type="button"
          className="mori-btn mori-btn-primary w-full py-3 text-sm"
          onClick={onMinimizeToAvatar}
        >
          Volver al avatar (solo flotante)
        </button>
      )}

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

      <div
        className="space-y-3 rounded-2xl p-4"
        style={{ border: "1px solid var(--mori-border)" }}
      >
        <div
          className="text-xs tracking-[0.14em] uppercase"
          style={{ color: "var(--mori-cyan)", fontFamily: "var(--mori-font-display)" }}
        >
          Avatar a tu gusto
        </div>
        <div className="flex items-center gap-4">
          <MoriAvatar
            state="smile"
            size={72}
            style={config.avatarStyle || "girl"}
            emoji={
              config.avatarStyle === "boy"
                ? "👦"
                : config.avatarStyle === "girl"
                  ? "👩"
                  : config.avatarEmoji || "👩"
            }
            imagePath={config.avatarImagePath || ""}
          />
          <p className="text-xs leading-relaxed" style={{ color: "var(--mori-muted)" }}>
            Elige 👩 Chica, 👦 Chico, otro emoji o tu foto. Sin bordes en el flotante.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {AVATAR_PRESETS.map((p) => {
            const active = (config.avatarStyle || "girl") === p.id;
            return (
              <button
                key={p.id}
                type="button"
                className="mori-btn px-1 py-2 text-center"
                style={{
                  borderColor: active ? "rgba(79,209,255,0.7)" : undefined,
                  boxShadow: active ? "0 0 12px rgba(79,209,255,0.25)" : undefined,
                }}
                onClick={() => {
                  if (p.id === "girl") onChange({ avatarStyle: "girl", avatarEmoji: "👩" });
                  else if (p.id === "boy") onChange({ avatarStyle: "boy", avatarEmoji: "👦" });
                  else onChange({ avatarStyle: p.id });
                }}
              >
                <div className="text-[11px] font-medium">{p.label}</div>
                <div className="text-[9px] opacity-70">{p.hint}</div>
              </button>
            );
          })}
        </div>

        {config.avatarStyle === "emoji" && (
          <div>
            <div className="mori-label mb-2">Emoji principal</div>
            <div className="flex flex-wrap gap-1.5">
              {EMOJI_PICKS.map((em) => (
                <button
                  key={em}
                  type="button"
                  className="mori-btn px-2 py-1 text-lg leading-none"
                  style={{
                    borderColor:
                      config.avatarEmoji === em ? "rgba(79,209,255,0.7)" : undefined,
                  }}
                  onClick={() => onChange({ avatarStyle: "emoji", avatarEmoji: em })}
                >
                  {em}
                </button>
              ))}
            </div>
            <input
              className="mori-input mt-2"
              value={config.avatarEmoji || ""}
              onChange={(e) =>
                onChange({ avatarStyle: "emoji", avatarEmoji: e.target.value.slice(0, 4) })
              }
              placeholder="O pega cualquier emoji…"
            />
          </div>
        )}

        {config.avatarStyle === "custom" && (
          <div className="space-y-2">
            <Field label="Ruta de tu imagen (PNG / JPG / WEBP / GIF)">
              <input
                className="mori-input"
                value={avatarSource}
                onChange={(e) => setAvatarSource(e.target.value)}
                placeholder="/Users/…/foto.png"
              />
            </Field>
            <button
              type="button"
              className="mori-btn mori-btn-primary"
              disabled={importingAvatar}
              onClick={() => void importAvatar()}
            >
              {importingAvatar ? "Cargando…" : "Usar esta imagen"}
            </button>
            {config.avatarImagePath ? (
              <p className="text-[11px]" style={{ color: "var(--mori-muted)" }}>
                Activa: {config.avatarImagePath.split("/").pop()}
              </p>
            ) : null}
          </div>
        )}
      </div>

      <Field label="Idioma de respuesta">
        <input className="mori-input" value="Solo español" disabled />
      </Field>

      <Field label="Ciudad de respaldo (si no hay GPS)">
        <input
          className="mori-input"
          value={config.city}
          onChange={(e) => onChange({ city: e.target.value })}
          placeholder="Guadalajara, Spain"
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
          Mi ubicación
        </div>
        <p className="text-xs leading-relaxed" style={{ color: "var(--mori-muted)" }}>
          Para clima y “dónde estoy”, MORI necesita tu GPS. Pulsa el botón: macOS
          pedirá permiso. Si ya lo denegaste, abre Privacidad → Ubicación y activa
          MORI AI.
        </p>
        <button
          className="mori-btn mori-btn-primary w-full"
          type="button"
          disabled={locBusy}
          onClick={() => void activateLiveLocation()}
        >
          {locBusy ? "Activando ubicación…" : "Activar mi ubicación"}
        </button>
        {locLabel ? (
          <p className="text-sm" style={{ color: "var(--mori-teal)" }}>
            Ahora te ubico en: <strong>{locLabel}</strong>
          </p>
        ) : null}
        {locHint ? (
          <p className="text-xs leading-relaxed" style={{ color: "var(--mori-muted)" }}>
            {locHint}
          </p>
        ) : null}
        <label className="flex items-center gap-3 text-sm" style={{ color: "var(--mori-muted)" }}>
          <input
            type="checkbox"
            checked={config.useLiveLocation !== false}
            onChange={(e) => onChange({ useLiveLocation: e.target.checked })}
          />
          Usar ubicación en vivo (GPS) para clima y “dónde estoy”
        </label>
        <button
          className="mori-btn"
          type="button"
          onClick={() => {
            void invoke("open_privacy_settings", { pane: "location" })
              .then(() =>
                onNotify?.(
                  "Ubicación",
                  "Ajustes → Privacidad → Ubicación. Activa MORI AI.",
                  "info",
                ),
              )
              .catch((err) =>
                onNotify?.("Ubicación", (err as Error).message, "error"),
              );
          }}
        >
          Abrir Privacidad → Ubicación
        </button>
      </div>

      <div
        className="space-y-3 rounded-2xl p-4"
        style={{ border: "1px solid var(--mori-border)" }}
      >
        <div
          className="text-xs tracking-[0.14em] uppercase"
          style={{ color: "var(--mori-cyan)", fontFamily: "var(--mori-font-display)" }}
        >
          Permisos del Mac
        </div>
        <p
          className="text-sm font-medium"
          style={{ color: axOk ? "var(--mori-teal)" : "#e85d4c" }}
        >
          Accesibilidad:{" "}
          {axOk === null
            ? "comprobando…"
            : axOk
              ? "OK — macOS confía en esta copia de MORI (teclado/pegar)"
              : "NO para ESTA copia — el interruptor antiguo no vale. Quita MORI AI de la lista, añade /Applications/MORI AI.app, azul ON, Cmd+Q y reabre."}
        </p>
        <p className="text-xs leading-relaxed" style={{ color: "var(--mori-muted)" }}>
          Escribir/leer necesita Accesibilidad + Automatización. Si el diálogo vuelve
          a salir con el permiso “ya dado”, es una entrada vieja: bórrala y añade la
          de /Applications. En terminal: <code>npm run fix:ax</code>. Automatización:
          MORI AI → System Events + Telegram + Safari ON.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            className="mori-btn mori-btn-primary"
            type="button"
            onClick={() => {
              void invoke<string>("open_all_privacy_settings")
                .then((msg) => {
                  void invoke("request_accessibility");
                  onNotify?.("Ultra permisos", msg, "info");
                })
                .catch((err) =>
                  onNotify?.("Permisos", (err as Error).message, "error"),
                );
            }}
          >
            Ultra permisos (abrir todo)
          </button>
          <button
            className="mori-btn mori-btn-primary"
            type="button"
            onClick={() => {
              void invoke<string>("request_automation")
                .then((msg) => onNotify?.("Automatización", msg, "info"))
                .catch((err) =>
                  onNotify?.("Automatización", (err as Error).message, "error"),
                );
            }}
          >
            Pedir Automatización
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
                    : "Apaga y enciende MORI AI (azul), luego Cmd+Q y reabre.",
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
            onClick={() => {
              void invoke("open_external", { target: "Telegram" })
                .then(() =>
                  onNotify?.(
                    "Prueba abrir",
                    "Pedí abrir Telegram (no necesita Accesibilidad).",
                    "success",
                  ),
                )
                .catch((err) =>
                  onNotify?.("Prueba abrir", (err as Error).message, "error"),
                );
            }}
          >
            Probar abrir Telegram
          </button>
          <button
            className="mori-btn"
            type="button"
            onClick={() => {
              void invoke<string>("request_automation")
                .then((msg) => onNotify?.("Automatización", msg, "info"))
                .catch(() =>
                  void invoke("open_privacy_settings", { pane: "automation" }),
                );
            }}
          >
            Automatización
          </button>
          <button
            className="mori-btn mori-btn-primary"
            type="button"
            onClick={() => {
              void invoke<string>("request_screen_recording")
                .then((msg) => onNotify?.("Pantalla", msg, "success"))
                .catch((err) =>
                  onNotify?.("Pantalla", (err as Error).message, "error"),
                );
            }}
          >
            Probar / pedir leer pantalla
          </button>
          <button
            className="mori-btn"
            type="button"
            onClick={() => void invoke("open_privacy_settings", { pane: "screen" })}
          >
            Ajustes grabación
          </button>
          <button
            className="mori-btn"
            type="button"
            onClick={() => void invoke("open_privacy_settings", { pane: "fulldisk" })}
          >
            Disco completo
          </button>
        </div>
        <p className="text-[11px] leading-relaxed" style={{ color: "var(--mori-muted)" }}>
          macOS no puede dar permisos sola: tú activas MORI AI en cada lista. Voz: “dame todos
          los permisos”. Luego: “escribe hola en el chat abierto en Telegram”.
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

      <Field label="Cerebro (GPT)">
        <select
          className="mori-input"
          value={config.model}
          onChange={(e) => onChange({ model: e.target.value })}
        >
          {chatModelChoices().map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Modo de voz">
        <select
          className="mori-input"
          value={config.voiceMode || "pipeline"}
          onChange={(e) => onChange({ voiceMode: e.target.value as VoiceMode })}
        >
          <option value="pipeline">Clásico (STT → GPT-5.5 → TTS) — recomendado</option>
          <option value="realtime">Realtime OpenAI (experimental)</option>
        </select>
      </Field>
      <p className="text-[11px]" style={{ color: "var(--mori-muted)" }}>
        Usa el modo Clásico para que te escuche y hable bien. Realtime aún falla a
        menudo en el avatar de macOS; si no conecta, vuelve solo al Clásico.
      </p>

      <Field label="Modo overlay">
        <select
          className="mori-input"
          value={config.overlayMode}
          onChange={(e) => onChange({ overlayMode: e.target.value as OverlayMode })}
        >
          <option value="floating">Isla (arriba centro)</option>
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
          Voz local (estilo Xiaozhi · dentro de MORI)
        </div>
        <p className="text-xs leading-relaxed" style={{ color: "var(--mori-muted)" }}>
          Dictado del Mac + Ollama (cerebro) + TTS local. El control del escritorio
          sigue en MORI. Opcional: sidecar Docker Xiaozhi para FunASR/TTS avanzado.
          Dictado sistema: {nativeSpeechAvailable() ? "disponible" : "no disponible"}.
        </p>
        <Field label="Motor de voz">
          <select
            className="mori-input"
            value={config.voiceBackend || "local"}
            onChange={(e) =>
              onChange({ voiceBackend: e.target.value as VoiceBackend })
            }
          >
            <option value="local">Local (Xiaozhi-style · recomendado)</option>
            <option value="cloud">Nube OpenAI (STT/LLM)</option>
          </select>
        </Field>
        <Field label="URL LLM local (Ollama)">
          <input
            className="mori-input"
            value={config.localLlmUrl || "http://127.0.0.1:11434"}
            onChange={(e) => onChange({ localLlmUrl: e.target.value })}
            placeholder="http://127.0.0.1:11434"
          />
        </Field>
        <Field label="Modelo Ollama">
          <input
            className="mori-input"
            value={config.localLlmModel || "llama3.2"}
            onChange={(e) => onChange({ localLlmModel: e.target.value })}
            placeholder="llama3.2"
          />
        </Field>
        <Field label="STT HTTP opcional (FunASR/Xiaozhi)">
          <input
            className="mori-input"
            value={config.localSttUrl || ""}
            onChange={(e) => onChange({ localSttUrl: e.target.value })}
            placeholder="Vacío = dictado del sistema macOS"
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="mori-btn flex-1"
            disabled={localBusy}
            onClick={() => {
              setLocalBusy(true);
              void invoke<string>("ensure_ollama")
                .then((msg) => {
                  setLocalNote(msg);
                  onNotify?.("Ollama", msg, "success");
                })
                .catch((err) =>
                  onNotify?.("Ollama", (err as Error).message, "error"),
                )
                .finally(() => setLocalBusy(false));
            }}
          >
            Arrancar Ollama
          </button>
          <button
            type="button"
            className="mori-btn flex-1"
            disabled={localBusy}
            onClick={() => {
              setLocalBusy(true);
              void invoke<string>("start_xiaozhi_sidecar")
                .then((msg) => {
                  setLocalNote(msg);
                  onNotify?.("Xiaozhi", msg, "success");
                })
                .catch((err) =>
                  onNotify?.("Xiaozhi", (err as Error).message, "error"),
                )
                .finally(() => setLocalBusy(false));
            }}
          >
            Sidecar Xiaozhi
          </button>
          <button
            type="button"
            className="mori-btn"
            disabled={localBusy}
            onClick={() => {
              void invoke("stop_xiaozhi_sidecar")
                .then(() => setLocalNote("Sidecar detenido"))
                .catch(() => undefined);
            }}
          >
            Parar sidecar
          </button>
        </div>
        {localNote ? (
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--mori-muted)" }}>
            {localNote}
          </p>
        ) : null}
      </div>

      <div
        className="space-y-3 rounded-2xl p-4"
        style={{ border: "1px solid var(--mori-border)" }}
      >
        <div
          className="text-xs tracking-[0.14em] uppercase"
          style={{ color: "var(--mori-cyan)", fontFamily: "var(--mori-font-display)" }}
        >
          Privacidad
        </div>
        <p className="text-xs leading-relaxed" style={{ color: "var(--mori-muted)" }}>
          Por defecto MORI no envía chat libre a la nube. Las órdenes del día
          y la voz local siguen funcionando. El ordenado nunca borra; el correo
          nunca se envía sin confirmación.
        </p>
        <label className="flex items-center gap-3 text-sm" style={{ color: "var(--mori-muted)" }}>
          <input
            type="checkbox"
            checked={config.allowCloudChat === true}
            onChange={(e) => onChange({ allowCloudChat: e.target.checked })}
          />
          Permitir chat con la API (nube)
        </label>
      </div>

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
        {onMinimizeToAvatar && (
          <button className="mori-btn" type="button" onClick={onMinimizeToAvatar}>
            Solo avatar
          </button>
        )}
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
