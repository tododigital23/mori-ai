import type { MoriConfig } from "../types";

export type PluginCommand = {
  id: string;
  label: string;
  description?: string;
  run: (args?: Record<string, unknown>) => Promise<string | void>;
};

export type MoriPluginContext = {
  config: MoriConfig;
  notify: (title: string, body: string) => void;
};

export interface MoriPlugin {
  id: string;
  name: string;
  description: string;
  enabled?: boolean;
  init: (ctx: MoriPluginContext) => Promise<void> | void;
  commands?: PluginCommand[];
  onEvent?: (event: string, payload?: unknown) => Promise<void> | void;
}
