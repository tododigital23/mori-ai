import type { MoriPlugin } from "../src/core/plugins/types";

export const dockerPlugin: MoriPlugin = {
  id: "docker",
  name: "Docker",
  description: "Comprobar contenedores y salud (stub Fase 2)",
  enabled: false,
  async init() {},
  commands: [
    {
      id: "status",
      label: "Estado",
      async run() {
        return "Docker plugin pendiente de implementación (Fase 2)";
      },
    },
  ],
};
