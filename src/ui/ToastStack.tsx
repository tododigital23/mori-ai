import { useEffect, useState } from "react";
import {
  subscribeNotifications,
  type MoriNotification,
} from "../core/notifications";

export function ToastStack() {
  const [items, setItems] = useState<MoriNotification[]>([]);

  useEffect(() => {
    return subscribeNotifications((n) => {
      setItems((prev) => [n, ...prev].slice(0, 4));
      setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== n.id));
      }, 4200);
    });
  }, []);

  return (
    <div className="pointer-events-none fixed right-4 top-4 z-50 flex w-80 flex-col gap-2">
      {items.map((n) => (
        <div
          key={n.id}
          className="mori-panel rounded-xl px-4 py-3 text-sm"
          style={{ animation: "mori-fade-up 0.25s ease" }}
        >
          <div
            className="mb-1 text-[10px] uppercase tracking-[0.14em]"
            style={{
              color:
                n.level === "error"
                  ? "var(--mori-danger)"
                  : n.level === "warn"
                    ? "var(--mori-amber)"
                    : "var(--mori-cyan)",
            }}
          >
            {n.title}
          </div>
          <div style={{ color: "var(--mori-muted)" }}>{n.body}</div>
        </div>
      ))}
    </div>
  );
}
