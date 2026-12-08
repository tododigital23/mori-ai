import { Store } from "@tauri-apps/plugin-store";
import { invoke } from "@tauri-apps/api/core";
import {
  DEFAULT_DAY,
  DEFAULT_HABITS,
  todayKey,
  type DayHabit,
  type DayState,
  type DayTask,
  type DayTimer,
  type PendingTidyMove,
} from "./types";

let storePromise: Promise<Store> | null = null;

async function getStore(): Promise<Store> {
  if (!storePromise) {
    storePromise = (async () => {
      try {
        await invoke("ensure_mori_dir");
      } catch {
        // browser preview
      }
      return Store.load("day.json");
    })();
  }
  return storePromise;
}

function migrate(raw: Partial<DayState> | undefined): DayState {
  const base: DayState = {
    ...DEFAULT_DAY,
    ...raw,
    tasks: Array.isArray(raw?.tasks) ? raw!.tasks! : [],
    timers: Array.isArray(raw?.timers) ? raw!.timers! : [],
    tidyUndo: Array.isArray(raw?.tidyUndo) ? raw!.tidyUndo! : [],
    pendingMail: raw?.pendingMail ?? null,
    pendingTidy: raw?.pendingTidy ?? null,
    habits: Array.isArray(raw?.habits) && raw!.habits!.length
      ? raw!.habits!
      : DEFAULT_HABITS.map((h) => ({ ...h })),
  };
  // Reset habit counts on new day
  const key = todayKey();
  base.habits = base.habits.map((h) => {
    if (h.dayKey === key) return h;
    return { ...h, count: 0, dayKey: key };
  });
  // Drop expired timers
  const now = Date.now();
  base.timers = base.timers.filter((t) => t.endsAt > now - 60_000);
  return base;
}

export async function loadDay(): Promise<DayState> {
  const store = await getStore();
  const raw = (await store.get<Partial<DayState>>("day")) || undefined;
  return migrate(raw);
}

async function saveDay(day: DayState): Promise<DayState> {
  const store = await getStore();
  await store.set("day", day);
  await store.save();
  return day;
}

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function addTask(title: string): Promise<DayTask> {
  const day = await loadDay();
  const task: DayTask = {
    id: uid(),
    title: title.trim(),
    done: false,
    createdAt: new Date().toISOString(),
  };
  day.tasks.unshift(task);
  await saveDay(day);
  return task;
}

export async function completeTask(id: string): Promise<DayState> {
  const day = await loadDay();
  day.tasks = day.tasks.map((t) => (t.id === id ? { ...t, done: true } : t));
  return saveDay(day);
}

export async function listOpenTasks(): Promise<DayTask[]> {
  const day = await loadDay();
  return day.tasks.filter((t) => !t.done);
}

export async function startTimer(
  label: string,
  minutes: number,
  kind: DayTimer["kind"] = "timer",
): Promise<DayTimer> {
  const day = await loadDay();
  // Replace existing focus/break when starting focus
  if (kind === "focus" || kind === "break") {
    day.timers = day.timers.filter((t) => t.kind === "timer");
  }
  const timer: DayTimer = {
    id: uid(),
    label,
    endsAt: Date.now() + Math.max(0.25, minutes) * 60_000,
    kind,
  };
  day.timers.push(timer);
  await saveDay(day);
  return timer;
}

export async function clearTimer(id: string): Promise<void> {
  const day = await loadDay();
  day.timers = day.timers.filter((t) => t.id !== id);
  await saveDay(day);
}

export async function activeTimers(): Promise<DayTimer[]> {
  const day = await loadDay();
  const now = Date.now();
  const live = day.timers.filter((t) => t.endsAt > now);
  if (live.length !== day.timers.length) {
    day.timers = live;
    await saveDay(day);
  }
  return live;
}

export async function bumpHabit(habitIdOrName: string): Promise<{
  habit: DayHabit;
  completedGoal: boolean;
}> {
  const day = await loadDay();
  const key = todayKey();
  const q = habitIdOrName.toLowerCase().trim();
  const idx = day.habits.findIndex(
    (h) =>
      h.id === q ||
      h.name.toLowerCase() === q ||
      h.name.toLowerCase().startsWith(q) ||
      (q.includes("agua") && h.id === "water") ||
      (q.includes("leer") && h.id === "read") ||
      (q.includes("lectura") && h.id === "read") ||
      ((q.includes("mover") || q.includes("ejerc")) && h.id === "move") ||
      (q.includes("medit") && h.id === "meditate"),
  );
  if (idx < 0) throw new Error(`No conozco el hábito “${habitIdOrName}”.`);
  let h = day.habits[idx];
  if (h.dayKey !== key) {
    h = { ...h, count: 0, dayKey: key };
  }
  h = { ...h, count: h.count + 1, dayKey: key };
  const completedGoal = h.count === h.goal;
  if (completedGoal) h = { ...h, streak: h.streak + 1 };
  day.habits[idx] = h;
  await saveDay(day);
  return { habit: h, completedGoal };
}

export async function setPendingTidy(
  moves: PendingTidyMove[] | null,
): Promise<void> {
  const day = await loadDay();
  day.pendingTidy = moves;
  await saveDay(day);
}

export async function setPendingMail(
  mail: DayState["pendingMail"],
): Promise<void> {
  const day = await loadDay();
  day.pendingMail = mail;
  await saveDay(day);
}

export async function setTidyUndo(moves: PendingTidyMove[]): Promise<void> {
  const day = await loadDay();
  day.tidyUndo = moves;
  await saveDay(day);
}

export async function getPendingTidy() {
  return (await loadDay()).pendingTidy;
}

export async function getPendingMail() {
  return (await loadDay()).pendingMail;
}

export async function getTidyUndo() {
  return (await loadDay()).tidyUndo;
}

export async function daySummaryLine(): Promise<string> {
  const day = await loadDay();
  const open = day.tasks.filter((t) => !t.done).length;
  const water = day.habits.find((h) => h.id === "water");
  const timers = day.timers.filter((t) => t.endsAt > Date.now());
  const parts: string[] = [];
  if (water) parts.push(`${water.count}/${water.goal} vasos`);
  parts.push(`${open} tarea${open === 1 ? "" : "s"} pendiente${open === 1 ? "" : "s"}`);
  if (timers[0]) {
    const mins = Math.max(1, Math.round((timers[0].endsAt - Date.now()) / 60_000));
    parts.push(`${timers[0].label}: ${mins} min`);
  }
  return parts.join(" · ");
}
