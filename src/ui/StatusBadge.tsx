import type { AvatarState } from "../core/types";

const LABELS: Record<AvatarState, string> = {
  idle: "en espera",
  listening: "escuchando",
  thinking: "procesando",
  speaking: "hablando",
  smile: "contento",
  surprise: "sorpresa",
};

export function StatusBadge({
  state,
  name = "MORI",
  active = true,
}: {
  state: AvatarState;
  name?: string;
  active?: boolean;
}) {
  const label = !active ? "desactivada" : LABELS[state];
  const color = !active
    ? "var(--mori-muted)"
    : state === "listening"
      ? "var(--mori-teal)"
      : state === "thinking"
        ? "var(--mori-amber)"
        : state === "speaking"
          ? "var(--mori-cyan)"
          : "var(--mori-cyan-dim)";

  return (
    <div
      className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs tracking-wide"
      style={{
        border: "1px solid var(--mori-border)",
        background: "rgba(5,12,22,0.65)",
        color: "var(--mori-muted)",
        fontFamily: "var(--mori-font-mono)",
      }}
    >
      <span
        className="h-2 w-2 rounded-full"
        style={{
          background: color,
          boxShadow: active ? "0 0 10px currentColor" : "none",
          animation:
            !active || state === "idle" ? undefined : "mori-pulse 1.4s ease-in-out infinite",
        }}
      />
      {name.toUpperCase()} · {label}
    </div>
  );
}
