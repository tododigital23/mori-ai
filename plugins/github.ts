import type { MoriPlugin } from "../src/core/plugins/types";

export const githubPlugin: MoriPlugin = {
  id: "github",
  name: "GitHub",
  description: "Integración GitHub (stub Fase 2)",
  enabled: false,
  async init() {
    // Fase 2: OAuth + issues/PRs
  },
  commands: [
    {
      id: "status",
      label: "Estado",
      async run() {
        return "GitHub plugin pendiente de implementación (Fase 2)";
      },
    },
  ],
};
