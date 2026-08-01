export type MoriNotification = {
  id: string;
  title: string;
  body: string;
  level: "info" | "success" | "warn" | "error";
  createdAt: number;
};

type Listener = (n: MoriNotification) => void;

const listeners = new Set<Listener>();

export function subscribeNotifications(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notify(
  title: string,
  body: string,
  level: MoriNotification["level"] = "info",
) {
  const n: MoriNotification = {
    id: crypto.randomUUID(),
    title,
    body,
    level,
    createdAt: Date.now(),
  };
  listeners.forEach((l) => l(n));
  return n;
}
