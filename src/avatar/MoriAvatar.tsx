import { useEffect, useRef } from "react";
import type { AvatarState } from "../core/types";

type Props = {
  state: AvatarState;
  mouthOpen?: number;
  size?: number;
  interactive?: boolean;
};

/** Design size — all coordinates are drawn at this scale, then scaled to `size`. */
const BASE = 220;

export function MoriAvatar({
  state,
  mouthOpen = 0,
  size = 220,
  interactive = false,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const blinkRef = useRef(1);
  const lookRef = useRef({ x: 0, y: 0 });
  const breathRef = useRef(0);
  const stateRef = useRef(state);
  const mouthRef = useRef(mouthOpen);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    mouthRef.current = mouthOpen;
  }, [mouthOpen]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let lastBlink = performance.now();
    let blinking = false;
    let blinkUntil = 0;

    const draw = (now: number) => {
      const dpr = window.devicePixelRatio || 1;
      const scale = size / BASE;
      if (canvas.width !== Math.round(size * dpr)) {
        canvas.width = Math.round(size * dpr);
        canvas.height = Math.round(size * dpr);
        canvas.style.width = `${size}px`;
        canvas.style.height = `${size}px`;
      }
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);

      breathRef.current = Math.sin(now / 700) * 2;
      if (!blinking && now - lastBlink > 2800 + Math.random() * 2200) {
        blinking = true;
        blinkUntil = now + 120;
        lastBlink = now;
      }
      if (blinking && now > blinkUntil) blinking = false;
      blinkRef.current = blinking ? 0.08 : 1;

      const s = stateRef.current;
      if (s === "listening" || s === "speaking") {
        lookRef.current.x += (0 - lookRef.current.x) * 0.08;
        lookRef.current.y += (-4 - lookRef.current.y) * 0.08;
      } else if (s === "thinking") {
        lookRef.current.x += (8 - lookRef.current.x) * 0.05;
        lookRef.current.y += (-6 - lookRef.current.y) * 0.05;
      } else {
        lookRef.current.x += (Math.sin(now / 1800) * 3 - lookRef.current.x) * 0.04;
        lookRef.current.y += (Math.cos(now / 2100) * 2 - lookRef.current.y) * 0.04;
      }

      ctx.clearRect(0, 0, BASE, BASE);

      const cx = BASE / 2;
      const cy = BASE / 2 + breathRef.current;

      const glow =
        s === "listening"
          ? "rgba(61,255,197,0.35)"
          : s === "thinking"
            ? "rgba(255,200,87,0.3)"
            : s === "speaking"
              ? "rgba(79,209,255,0.4)"
              : s === "surprise"
                ? "rgba(255,107,138,0.35)"
                : "rgba(79,209,255,0.18)";

      const grad = ctx.createRadialGradient(cx, cy, 20, cx, cy, BASE * 0.42);
      grad.addColorStop(0, glow);
      grad.addColorStop(1, "transparent");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, BASE * 0.42, 0, Math.PI * 2);
      ctx.fill();

      const headGrad = ctx.createLinearGradient(cx - 70, cy - 80, cx + 70, cy + 90);
      headGrad.addColorStop(0, "#16324f");
      headGrad.addColorStop(0.5, "#0d1b2e");
      headGrad.addColorStop(1, "#12263f");
      ctx.fillStyle = headGrad;
      ctx.strokeStyle = "rgba(79,209,255,0.55)";
      ctx.lineWidth = 2;
      roundRect(ctx, cx - 68, cy - 78, 136, 158, 48);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "rgba(8,18,32,0.85)";
      roundRect(ctx, cx - 52, cy - 40, 104, 78, 28);
      ctx.fill();

      const eyeY = cy - 8 + lookRef.current.y * 0.2;
      const eyeOpen = blinkRef.current;
      const eyeH = s === "surprise" ? 18 * eyeOpen : 12 * eyeOpen;
      const eyeColor =
        s === "listening" ? "#3dffc5" : s === "thinking" ? "#ffc857" : "#4fd1ff";

      drawEye(ctx, cx - 22 + lookRef.current.x, eyeY, 10, eyeH, eyeColor);
      drawEye(ctx, cx + 22 + lookRef.current.x, eyeY, 10, eyeH, eyeColor);

      ctx.strokeStyle = "rgba(232,244,255,0.55)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (s === "surprise") {
        ctx.moveTo(cx - 34, eyeY - 18);
        ctx.lineTo(cx - 12, eyeY - 22);
        ctx.moveTo(cx + 12, eyeY - 22);
        ctx.lineTo(cx + 34, eyeY - 18);
      } else if (s === "thinking") {
        ctx.moveTo(cx - 34, eyeY - 14);
        ctx.lineTo(cx - 12, eyeY - 18);
        ctx.moveTo(cx + 14, eyeY - 16);
        ctx.lineTo(cx + 34, eyeY - 12);
      } else {
        ctx.moveTo(cx - 34, eyeY - 14);
        ctx.lineTo(cx - 12, eyeY - 16);
        ctx.moveTo(cx + 12, eyeY - 16);
        ctx.lineTo(cx + 34, eyeY - 14);
      }
      ctx.stroke();

      const mouth = Math.max(
        0,
        Math.min(1, s === "speaking" ? Math.max(0.15, mouthRef.current) : mouthRef.current),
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

      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, BASE * 0.46, 0, Math.PI * 2);
      ctx.stroke();

      if (s === "thinking") {
        for (let i = 0; i < 3; i++) {
          const a = (now / 400 + i) % 3;
          ctx.fillStyle = `rgba(255,200,87,${0.3 + (a / 3) * 0.7})`;
          ctx.beginPath();
          ctx.arc(cx - 12 + i * 12, cy + 58, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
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
