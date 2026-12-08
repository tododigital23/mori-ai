import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { AvatarState, AvatarStyle } from "../core/types";

type Props = {
  state: AvatarState;
  mouthOpen?: number;
  size?: number;
  interactive?: boolean;
  style?: AvatarStyle;
  emoji?: string;
  imagePath?: string;
};

const BASE = 220;

const STATE_EMOJI: Record<AvatarState, string> = {
  idle: "",
  listening: "👂",
  thinking: "💭",
  speaking: "💬",
  smile: "😊",
  surprise: "😮",
};

export function MoriAvatar({
  state,
  mouthOpen = 0,
  size = 220,
  interactive = false,
  style = "girl",
  emoji = "👩",
  imagePath = "",
}: Props) {
  if (style === "girl") {
    return (
      <EmojiLook state={state} size={size} emoji="👩" interactive={interactive} />
    );
  }
  if (style === "boy") {
    return (
      <EmojiLook state={state} size={size} emoji="👦" interactive={interactive} />
    );
  }
  if (style === "emoji") {
    return (
      <EmojiLook
        state={state}
        size={size}
        emoji={emoji || "✨"}
        interactive={interactive}
      />
    );
  }
  if (style === "custom") {
    return (
      <CustomLook
        state={state}
        size={size}
        imagePath={imagePath}
        mouthOpen={mouthOpen}
        interactive={interactive}
        fallbackEmoji={emoji || "👩"}
      />
    );
  }
  if (style === "orb") {
    return (
      <CanvasLook
        state={state}
        mouthOpen={mouthOpen}
        size={size}
        interactive={interactive}
        draw={drawOrb}
      />
    );
  }
  return (
    <CanvasLook
      state={state}
      mouthOpen={mouthOpen}
      size={size}
      interactive={interactive}
      draw={drawRobot}
    />
  );
}

type DrawFn = (
  ctx: CanvasRenderingContext2D,
  now: number,
  state: AvatarState,
  mouth: number,
  blink: number,
  look: { x: number; y: number },
  breath: number,
  sway: number,
) => void;

function CanvasLook({
  state,
  mouthOpen,
  size,
  interactive,
  draw,
}: {
  state: AvatarState;
  mouthOpen: number;
  size: number;
  interactive: boolean;
  draw: DrawFn;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const blinkRef = useRef(1);
  const lookRef = useRef({ x: 0, y: 0 });
  const breathRef = useRef(0);
  const swayRef = useRef(0);
  const stateRef = useRef(state);
  const mouthRef = useRef(mouthOpen);
  const drawRef = useRef(draw);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    mouthRef.current = mouthOpen;
  }, [mouthOpen]);
  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let lastBlink = performance.now();
    let blinking = false;
    let blinkUntil = 0;

    const tick = (now: number) => {
      const dpr = window.devicePixelRatio || 1;
      const scale = size / BASE;
      if (canvas.width !== Math.round(size * dpr)) {
        canvas.width = Math.round(size * dpr);
        canvas.height = Math.round(size * dpr);
        canvas.style.width = `${size}px`;
        canvas.style.height = `${size}px`;
      }
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);

      breathRef.current = Math.sin(now / 650) * 3.2;
      swayRef.current = Math.sin(now / 1400) * 0.04;

      if (!blinking && now - lastBlink > 2600 + Math.random() * 2400) {
        blinking = true;
        blinkUntil = now + 110;
        lastBlink = now;
      }
      if (blinking && now > blinkUntil) blinking = false;
      blinkRef.current = blinking ? 0.08 : 1;

      const s = stateRef.current;
      if (s === "listening" || s === "speaking") {
        lookRef.current.x += (0 - lookRef.current.x) * 0.1;
        lookRef.current.y += (-5 - lookRef.current.y) * 0.1;
      } else if (s === "thinking") {
        lookRef.current.x += (10 - lookRef.current.x) * 0.06;
        lookRef.current.y += (-7 - lookRef.current.y) * 0.06;
      } else {
        lookRef.current.x += (Math.sin(now / 1600) * 5 - lookRef.current.x) * 0.05;
        lookRef.current.y += (Math.cos(now / 1900) * 3 - lookRef.current.y) * 0.05;
      }

      ctx.clearRect(0, 0, BASE, BASE);
      drawRef.current(
        ctx,
        now,
        s,
        mouthRef.current,
        blinkRef.current,
        lookRef.current,
        breathRef.current,
        swayRef.current,
      );
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  return (
    <div
      className="relative flex flex-col items-center select-none"
      data-tauri-drag-region={interactive || undefined}
      style={{ width: size, height: size }}
    >
      <canvas ref={canvasRef} />
    </div>
  );
}

function EmojiLook({
  state,
  size,
  emoji,
  interactive,
}: {
  state: AvatarState;
  size: number;
  emoji: string;
  interactive: boolean;
}) {
  const display = emoji || STATE_EMOJI[state] || "✨";
  const scale =
    state === "speaking"
      ? 1.06
      : state === "listening"
        ? 1.04
        : state === "thinking"
          ? 1.02
          : 1;

  return (
    <div
      className="mori-float relative flex items-center justify-center select-none bg-transparent"
      data-tauri-drag-region={interactive || undefined}
      style={{ width: size, height: size }}
    >
      <span
        className="leading-none"
        style={{
          fontSize: size * 0.88,
          transform: `scale(${scale})`,
          transition: "transform 120ms ease",
          filter:
            state === "listening"
              ? "drop-shadow(0 0 6px rgba(61,255,197,0.55))"
              : state === "speaking"
                ? "drop-shadow(0 0 6px rgba(79,209,255,0.55))"
                : state === "thinking"
                  ? "drop-shadow(0 0 6px rgba(255,200,87,0.45))"
                  : "drop-shadow(0 2px 4px rgba(0,0,0,0.25))",
        }}
        aria-hidden
      >
        {display}
      </span>
    </div>
  );
}

function CustomLook({
  state,
  size,
  imagePath,
  mouthOpen,
  interactive,
  fallbackEmoji,
}: {
  state: AvatarState;
  size: number;
  imagePath: string;
  mouthOpen: number;
  interactive: boolean;
  fallbackEmoji: string;
}) {
  const src = useMemo(() => {
    if (!imagePath) return "";
    try {
      return convertFileSrc(imagePath);
    } catch {
      return "";
    }
  }, [imagePath]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <EmojiLook
        state={state}
        size={size}
        emoji={fallbackEmoji || "✨"}
        interactive={interactive}
      />
    );
  }

  return (
    <div
      className="mori-float relative overflow-hidden select-none bg-transparent"
      data-tauri-drag-region={interactive || undefined}
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
      }}
    >
      <img
        src={src}
        alt="Avatar"
        draggable={false}
        onError={() => setFailed(true)}
        data-tauri-drag-region={interactive || undefined}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          display: "block",
          transform: state === "speaking" ? `scale(${1 + mouthOpen * 0.04})` : undefined,
          transition: "transform 80ms linear",
        }}
      />
    </div>
  );
}

/* ── Orb companion ──────────────────────────────────────── */

function drawOrb(
  ctx: CanvasRenderingContext2D,
  now: number,
  s: AvatarState,
  mouthRaw: number,
  blink: number,
  look: { x: number; y: number },
  breath: number,
  sway: number,
) {
  const cx = BASE / 2;
  const cy = BASE / 2 + breath * 0.8;
  const color =
    s === "listening"
      ? "#3dffc5"
      : s === "thinking"
        ? "#ffc857"
        : s === "surprise"
          ? "#ff6b8a"
          : "#7c9cff";

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(sway * 0.6);
  ctx.translate(-cx, -cy);

  const pulse = 0.55 + Math.sin(now / 450) * 0.25;
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = hexAlpha(color, 0.12 + pulse * 0.12 - i * 0.03);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 70 + i * 12 + Math.sin(now / 400 + i) * 3, 0, Math.PI * 2);
    ctx.stroke();
  }

  const body = ctx.createRadialGradient(cx - 18, cy - 22, 8, cx, cy, 78);
  body.addColorStop(0, "#eef2ff");
  body.addColorStop(0.35, color);
  body.addColorStop(1, "#14182e");
  ctx.fillStyle = body;
  ctx.shadowColor = color;
  ctx.shadowBlur = 22;
  ctx.beginPath();
  ctx.arc(cx, cy, 68, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  const eyeY = cy - 6 + look.y * 0.15;
  const eyeH = 10 * blink;
  ctx.fillStyle = "#0a1020";
  ctx.beginPath();
  ctx.ellipse(cx - 18 + look.x * 0.4, eyeY, 7, Math.max(1.2, eyeH), 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 18 + look.x * 0.4, eyeY, 7, Math.max(1.2, eyeH), 0, 0, Math.PI * 2);
  ctx.fill();

  const mouth = Math.max(
    0,
    Math.min(1, s === "speaking" ? Math.max(0.12, mouthRaw) : mouthRaw),
  );
  ctx.fillStyle = "#0a1020";
  ctx.beginPath();
  if (s === "smile" && mouth < 0.1) {
    ctx.strokeStyle = "#0a1020";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy + 18, 12, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else {
    ctx.ellipse(cx, cy + 22, 8 + mouth * 5, 3 + mouth * 10, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/* ── Classic robot (kept as option) ─────────────────────── */

function drawRobot(
  ctx: CanvasRenderingContext2D,
  now: number,
  s: AvatarState,
  mouthRaw: number,
  blink: number,
  look: { x: number; y: number },
  breath: number,
  sway: number,
) {
  const cx = BASE / 2;
  const cy = BASE / 2 + breath;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(sway);
  ctx.translate(-cx, -cy);

  const glow =
    s === "listening"
      ? "rgba(61,255,197,0.42)"
      : s === "thinking"
        ? "rgba(255,200,87,0.38)"
        : s === "speaking"
          ? "rgba(79,209,255,0.48)"
          : s === "surprise"
            ? "rgba(255,107,138,0.4)"
            : "rgba(79,209,255,0.22)";

  const pulse = 0.55 + Math.sin(now / 500) * 0.35;
  for (let r = 0; r < 2; r++) {
    const rad = BASE * (0.38 + r * 0.07 + Math.sin(now / 480 + r) * 0.012);
    ctx.strokeStyle =
      s === "listening"
        ? `rgba(61,255,197,${0.12 + pulse * 0.18 - r * 0.05})`
        : `rgba(79,209,255,${0.1 + pulse * 0.15 - r * 0.04})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
  }

  const grad = ctx.createRadialGradient(cx, cy, 16, cx, cy, BASE * 0.44);
  grad.addColorStop(0, glow);
  grad.addColorStop(1, "transparent");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, BASE * 0.44, 0, Math.PI * 2);
  ctx.fill();

  const ant = Math.sin(now / 420) * 4;
  ctx.strokeStyle = "rgba(79,209,255,0.7)";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(cx - 28, cy - 70);
  ctx.quadraticCurveTo(cx - 40, cy - 95 + ant, cx - 36, cy - 102 + ant);
  ctx.moveTo(cx + 28, cy - 70);
  ctx.quadraticCurveTo(cx + 40, cy - 95 - ant, cx + 36, cy - 102 - ant);
  ctx.stroke();
  ctx.fillStyle = s === "listening" ? "#3dffc5" : "#4fd1ff";
  ctx.shadowColor = ctx.fillStyle;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(cx - 36, cy - 102 + ant, 5, 0, Math.PI * 2);
  ctx.arc(cx + 36, cy - 102 - ant, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  const headGrad = ctx.createLinearGradient(cx - 70, cy - 80, cx + 70, cy + 90);
  headGrad.addColorStop(0, "#16324f");
  headGrad.addColorStop(0.5, "#0d1b2e");
  headGrad.addColorStop(1, "#12263f");
  ctx.fillStyle = headGrad;
  ctx.strokeStyle = "rgba(79,209,255,0.6)";
  ctx.lineWidth = 2;
  roundRect(ctx, cx - 68, cy - 78, 136, 158, 48);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "rgba(8,18,32,0.88)";
  roundRect(ctx, cx - 52, cy - 40, 104, 78, 28);
  ctx.fill();

  const eyeY = cy - 8 + look.y * 0.2;
  const eyeOpen = blink;
  const eyeH = s === "surprise" ? 18 * eyeOpen : 12 * eyeOpen;
  const eyeColor =
    s === "listening" ? "#3dffc5" : s === "thinking" ? "#ffc857" : "#4fd1ff";

  drawEye(ctx, cx - 22 + look.x, eyeY, 10, eyeH, eyeColor);
  drawEye(ctx, cx + 22 + look.x, eyeY, 10, eyeH, eyeColor);

  ctx.strokeStyle = "rgba(232,244,255,0.55)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - 34, eyeY - 14);
  ctx.lineTo(cx - 12, eyeY - 16);
  ctx.moveTo(cx + 12, eyeY - 16);
  ctx.lineTo(cx + 34, eyeY - 14);
  ctx.stroke();

  const mouth = Math.max(
    0,
    Math.min(1, s === "speaking" ? Math.max(0.18, mouthRaw) : mouthRaw),
  );
  const mouthY = cy + 28;
  ctx.strokeStyle = eyeColor;
  ctx.fillStyle = "rgba(5,12,22,0.9)";
  ctx.lineWidth = 2;
  if (s === "smile" && mouth < 0.1) {
    ctx.beginPath();
    ctx.arc(cx, mouthY - 2, 16, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else if (s === "surprise" && mouth < 0.2) {
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + 2, 7, 10, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    const mh = 3 + mouth * 16;
    const mw = 18 + mouth * 8;
    ctx.beginPath();
    ctx.ellipse(cx, mouthY, mw / 2, mh / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (s === "listening") {
    for (let i = 0; i < 4; i++) {
      const h = 6 + Math.abs(Math.sin(now / 180 + i)) * 14;
      ctx.fillStyle = `rgba(61,255,197,${0.45 + (i % 2) * 0.25})`;
      ctx.fillRect(cx - 18 + i * 10, cy + 52 - h / 2, 4, h);
    }
  }
  if (s === "thinking") {
    for (let i = 0; i < 3; i++) {
      const bounce = Math.sin(now / 280 + i) * 3;
      ctx.fillStyle = `rgba(255,200,87,${0.45 + i * 0.15})`;
      ctx.beginPath();
      ctx.arc(cx - 12 + i * 12, cy + 58 + bounce, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (s === "speaking") {
    for (let i = 0; i < 5; i++) {
      const ang = now / 500 + i * 1.2;
      const rr = 78 + Math.sin(now / 300 + i) * 6;
      ctx.fillStyle = `rgba(79,209,255,${0.35 + (i % 2) * 0.25})`;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr * 0.7, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  color: string,
) {
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, Math.max(1.2, ry), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#041018";
  ctx.beginPath();
  ctx.ellipse(x, y, rx * 0.35, Math.max(1, ry * 0.45), 0, 0, Math.PI * 2);
  ctx.fill();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hexAlpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${a})`;
}

export type AvatarLookPayload = {
  style: AvatarStyle;
  emoji: string;
  imagePath: string;
};
