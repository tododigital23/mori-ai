import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { MoriAvatar } from "../avatar/MoriAvatar";
import type { AvatarState } from "../core/types";
import "../styles/theme.css";

export default function OverlayApp() {
  const [state, setState] = useState<AvatarState>("idle");
  const [mouth, setMouth] = useState(0);
  const [label, setLabel] = useState("NOE");

  useEffect(() => {
    const unsubs = [
      listen<AvatarState>("mori://avatar-state", (e) => setState(e.payload)),
      listen<number>("mori://mouth", (e) => setMouth(e.payload)),
      listen<string>("mori://name", (e) => setLabel(e.payload || "NOE")),
    ];
    return () => {
      void Promise.all(unsubs).then((fns) => fns.forEach((u) => u()));
    };
  }, []);

  return (
    <div
      className="flex h-screen w-screen flex-col items-center justify-center overflow-hidden bg-transparent"
      data-tauri-drag-region
      onMouseDown={() => {
        void getCurrentWindow().startDragging();
      }}
      onDoubleClick={() => {
        void invoke("show_main_window");
      }}
      title="Arrastra · doble clic = ajustes"
    >
      <div
        className="flex flex-col items-center rounded-2xl px-1.5 py-1"
        style={{
          background: "rgba(6,12,22,0.2)",
          border: "1px solid rgba(79,209,255,0.2)",
          backdropFilter: "blur(6px)",
        }}
        data-tauri-drag-region
      >
        <MoriAvatar state={state} mouthOpen={mouth} size={64} interactive />
        <div
          className="mt-0.5 text-center text-[8px] tracking-[0.14em] leading-none opacity-75"
          style={{ color: "var(--mori-cyan)", fontFamily: "var(--mori-font-display)" }}
          data-tauri-drag-region
        >
          {label.slice(0, 8).toUpperCase()}
        </div>
      </div>
    </div>
  );
}
