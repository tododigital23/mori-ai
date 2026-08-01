import type { MoriPlugin } from "../src/core/plugins/types";

export const telegramPlugin: MoriPlugin = {
  id: "telegram",
  name: "Telegram",
  description: "Bot / notificaciones Telegram (stub Fase 2)",
  enabled: false,
  async init() {},
  commands: [
    {
      id: "status",
      label: "Estado",
      async run() {
        return "Telegram plugin pendiente de implementación (Fase 2)";
      },
    },
  ],
};
