import type { MoriPlugin } from "../src/core/plugins/types";
import { dictateFromText } from "../src/core/dictation/smartDictation";
import { loadConfig } from "../src/core/config/store";

export const cursorPlugin: MoriPlugin = {
  id: "cursor",
  name: "Cursor",
  description: "Dictado inteligente y contexto del proyecto abierto en Cursor",
  enabled: true,
  async init(ctx) {
    console.info(
      "[cursor] ready",
      ctx.config.projectPath || "(sin proyecto configurado)",
    );
  },
  commands: [
    {
      id: "dictate",
      label: "Dictar a Cursor",
      description: "Mejora un texto y lo escribe en la app enfocada",
      async run(args) {
        const config = await loadConfig();
        const raw = String(args?.text || "");
        if (!raw) return "Sin texto para dictar";
        return dictateFromText(config, raw);
      },
    },
    {
      id: "project-info",
      label: "Info del proyecto",
      async run() {
        const config = await loadConfig();
        return config.projectPath || "Sin proyecto configurado";
      },
    },
  ],
  async onEvent(event, payload) {
    if (event === "dictation:done") {
      console.info("[cursor] dictation done", payload);
    }
  },
};
