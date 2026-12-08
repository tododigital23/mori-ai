/** Troko-Desk style day companion data (local only). */

export type DayTask = {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
};

export type DayTimer = {
  id: string;
  label: string;
  /** unix ms when timer ends */
  endsAt: number;
  kind: "timer" | "focus" | "break";
};

export type DayHabit = {
  id: string;
  name: string;
  /** emoji / scene key */
  scene: string;
  goal: number;
  count: number;
  /** YYYY-MM-DD of last check-in day */
  dayKey: string;
  streak: number;
};

export type PendingTidyMove = {
  from: string;
  to: string;
  name: string;
};

export type DayState = {
  tasks: DayTask[];
  timers: DayTimer[];
  habits: DayHabit[];
  /** Last desktop tidy undo log (paths moved) */
  tidyUndo: PendingTidyMove[];
  /** Mail draft waiting for spoken yes */
  pendingMail?: {
    to: string;
    subject: string;
    body: string;
  } | null;
  /** Desktop tidy preview waiting for confirm */
  pendingTidy?: PendingTidyMove[] | null;
};

export const DEFAULT_HABITS: DayHabit[] = [
  {
    id: "water",
    name: "Agua",
    scene: "drink",
    goal: 8,
    count: 0,
    dayKey: "",
    streak: 0,
  },
  {
    id: "read",
    name: "Lectura",
    scene: "read",
    goal: 1,
    count: 0,
    dayKey: "",
    streak: 0,
  },
  {
    id: "move",
    name: "Moverse",
    scene: "lift",
    goal: 1,
    count: 0,
    dayKey: "",
    streak: 0,
  },
  {
    id: "meditate",
    name: "Meditar",
    scene: "meditate",
    goal: 1,
    count: 0,
    dayKey: "",
    streak: 0,
  },
];

export const DEFAULT_DAY: DayState = {
  tasks: [],
  timers: [],
  habits: DEFAULT_HABITS.map((h) => ({ ...h })),
  tidyUndo: [],
  pendingMail: null,
  pendingTidy: null,
};

export function todayKey(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}
