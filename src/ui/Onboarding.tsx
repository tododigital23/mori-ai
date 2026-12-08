import { useState } from "react";
import type { MoriConfig } from "../core/types";
import { MoriAvatar } from "../avatar/MoriAvatar";

type Props = {
  config: MoriConfig;
  onComplete: (patch: Partial<MoriConfig>) => void;
};

export function Onboarding({ config, onComplete }: Props) {
  const [step, setStep] = useState(0);
  const [userName, setUserName] = useState(config.userName);
  const [apiKey, setApiKey] = useState(config.apiKey);

  const steps = [
    {
      title: "Hola, soy MORI",
      body: "Tu compañero digital de escritorio. No soy un chatbot: trabajo contigo, recuerdo tus proyectos y te ayudo a programar con la voz.",
    },
    {
      title: "¿Cómo te llamo?",
      body: "Usaré tu nombre en nuestras conversaciones.",
      field: (
        <input
          className="mori-input mt-4"
          value={userName}
          onChange={(e) => setUserName(e.target.value)}
          placeholder="Tu nombre"
        />
      ),
    },
    {
      title: "Conecta tu inteligencia",
      body: "Necesito una API key OpenAI-compatible para chat, voz y memoria semántica. Se guarda solo en tu máquina.",
      field: (
        <input
          className="mori-input mt-4"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="sk-..."
        />
      ),
    },
    {
      title: "Permisos macOS",
      body: "Activa Micrófono y Accesibilidad en Ajustes del Sistema. MORI te escuchará sola (sin pulsar). En Ajustes podrás clonar tu voz con ElevenLabs y poner tu ciudad para el clima.",
    },
  ];

  const current = steps[step];

  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="mori-panel w-full max-w-xl rounded-3xl p-8" style={{ animation: "mori-fade-up 0.45s ease" }}>
        <div className="mb-6 flex justify-center">
          <MoriAvatar
            state={step === 0 ? "smile" : step === 3 ? "listening" : "idle"}
            size={180}
            style={config.avatarStyle || "girl"}
            emoji={config.avatarEmoji || "👩"}
            imagePath={config.avatarImagePath || ""}
          />
        </div>
        <div
          className="mb-2 text-center text-xs tracking-[0.25em]"
          style={{ color: "var(--mori-cyan)", fontFamily: "var(--mori-font-display)" }}
        >
          MORI AI
        </div>
        <h1
          className="mb-3 text-center text-2xl"
          style={{ fontFamily: "var(--mori-font-display)" }}
        >
          {current.title}
        </h1>
        <p className="text-center text-sm leading-relaxed" style={{ color: "var(--mori-muted)" }}>
          {current.body}
        </p>
        {current.field}

        <div className="mt-8 flex items-center justify-between">
          <span className="text-xs" style={{ color: "var(--mori-muted)" }}>
            {step + 1} / {steps.length}
          </span>
          <div className="flex gap-2">
            {step > 0 && (
              <button className="mori-btn" type="button" onClick={() => setStep((s) => s - 1)}>
                Atrás
              </button>
            )}
            {step < steps.length - 1 ? (
              <button
                className="mori-btn mori-btn-primary"
                type="button"
                onClick={() => setStep((s) => s + 1)}
              >
                Continuar
              </button>
            ) : (
              <button
                className="mori-btn mori-btn-primary"
                type="button"
                onClick={() =>
                  onComplete({
                    userName: userName.trim() || "amigo",
                    apiKey: apiKey.trim(),
                    onboardingComplete: true,
                  })
                }
              >
                Empezar con MORI
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
