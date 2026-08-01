import type { MoriConfig } from "../types";
import { notify } from "../notifications";
import type { MoriPlugin, MoriPluginContext } from "./types";
import { cursorPlugin } from "../../../plugins/cursor";
import { githubPlugin } from "../../../plugins/github";
import { telegramPlugin } from "../../../plugins/telegram";
import { dockerPlugin } from "../../../plugins/docker";

class PluginHost {
  private plugins = new Map<string, MoriPlugin>();
  private ready = false;

  register(plugin: MoriPlugin) {
    this.plugins.set(plugin.id, plugin);
  }

  async initAll(config: MoriConfig) {
    const ctx: MoriPluginContext = {
      config,
      notify: (title, body) => notify(title, body, "info"),
    };
    for (const plugin of this.plugins.values()) {
      if (plugin.enabled === false) continue;
      await plugin.init(ctx);
    }
    this.ready = true;
  }

  list() {
    return [...this.plugins.values()];
  }

  get(id: string) {
    return this.plugins.get(id);
  }

  async runCommand(pluginId: string, commandId: string, args?: Record<string, unknown>) {
    const plugin = this.plugins.get(pluginId);
    const cmd = plugin?.commands?.find((c) => c.id === commandId);
    if (!cmd) throw new Error(`Command ${pluginId}:${commandId} not found`);
    return cmd.run(args);
  }

  async emit(event: string, payload?: unknown) {
    for (const plugin of this.plugins.values()) {
      await plugin.onEvent?.(event, payload);
    }
  }

  isReady() {
    return this.ready;
  }
}

export const pluginHost = new PluginHost();

export function registerDefaultPlugins() {
  pluginHost.register(cursorPlugin);
  pluginHost.register(githubPlugin);
  pluginHost.register(telegramPlugin);
  pluginHost.register(dockerPlugin);
}
