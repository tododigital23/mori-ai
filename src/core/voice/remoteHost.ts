import { emit } from "@tauri-apps/api/event";
import type { MoriConfig } from "../types";

/** Main webview → overlay mic bridge (avatar mode). */
export async function remoteMicStart(config: MoriConfig) {
  await emit("mori://mic-start", config);
}

export async function remoteMicStop() {
  await emit("mori://mic-stop");
}

export async function remoteMicPause() {
  await emit("mori://mic-pause");
}

export async function remoteMicResume() {
  await emit("mori://mic-resume");
}

export async function remoteMicUnstick() {
  await emit("mori://mic-unstick");
}

export async function remoteMicForceWake(config: MoriConfig) {
  await emit("mori://mic-force", config);
}

export async function remoteSpeak(config: MoriConfig, text: string) {
  await emit("mori://speak", { config, text });
}

export async function remoteSpeakStop() {
  await emit("mori://speak-stop");
}

export async function remoteConfigSync(config: MoriConfig) {
  await emit("mori://mic-config", config);
}
