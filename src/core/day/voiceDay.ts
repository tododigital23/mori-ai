/**
 * Troko-Desk day intents: tasks, timers, focus, habits, tidy, mail draft.
 */

export type DayVoiceCommand =
  | { type: "day_task"; title: string }
  | { type: "day_timer"; minutes: number; label: string }
  | { type: "day_focus"; minutes: number; label: string }
  | { type: "day_rest" }
  | { type: "day_habit"; habit: string }
  | { type: "day_summary" }
  | { type: "day_tidy_preview" }
  | { type: "day_tidy_confirm" }
  | { type: "day_tidy_undo" }
  | { type: "day_tidy_cancel" }
  | { type: "day_confirm_pending" }
  | { type: "day_cancel_pending" }
  | {
      type: "day_mail_draft";
      to: string;
      subject: string;
      body: string;
    }
  | { type: "day_mail_confirm" }
  | { type: "day_mail_cancel" };

function normalize(text: string) {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.,!?;:¡¿]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseMinutes(raw: string): number | null {
  const m = raw.match(/(\d+(?:[.,]\d+)?)\s*(min(?:uto)?s?|m\b)?/i);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

export function detectDayCommand(text: string): DayVoiceCommand | null {
  const lower = normalize(text);

  // Confirm / cancel pending actions
  if (
    /\b(si|sí|confirma|confirmar|adelante|ok|vale|hazlo|aplica(?:lo)?)\b/.test(
      lower,
    ) &&
    /\b(correo|mail|tidy|escritorio|orden|mueve|mover)\b/.test(lower)
  ) {
    if (/\b(correo|mail|email)\b/.test(lower)) return { type: "day_mail_confirm" };
    return { type: "day_tidy_confirm" };
  }
  if (
    /^(si|sí|confirma|confirmar|adelante|ok|vale|hazlo|aplica|aplica lo)$/.test(
      lower,
    )
  ) {
    // Bare yes — companion resolves pending mail first, then tidy
    return { type: "day_confirm_pending" };
  }
  if (
    /\b(no|cancelar|cancela|olv[ií]dalo|deja)\b/.test(lower) &&
    /\b(correo|mail|escritorio|orden|tidy)\b/.test(lower)
  ) {
    if (/\b(correo|mail)\b/.test(lower)) return { type: "day_mail_cancel" };
    return { type: "day_tidy_cancel" };
  }
  if (/^(no|cancelar|cancela|olvidalo)$/.test(lower)) {
    return { type: "day_cancel_pending" };
  }

  if (
    /\b(deshacer|undo)\b/.test(lower) &&
    /\b(escritorio|orden|tidy|organiz)\b/.test(lower)
  ) {
    return { type: "day_tidy_undo" };
  }

  if (
    /\b(ordena|ordenar|organiza|organizar|limpia|limpiar|tidy)\b/.test(lower) &&
    /\b(escritorio|desktop|mesa)\b/.test(lower)
  ) {
    return { type: "day_tidy_preview" };
  }

  // Mail draft — never send
  const mail =
    lower.match(
      /\b(?:responde|responder|contesta|contestar)\s+(?:a\s+)?([a-z0-9.@_\-]+)\s+(?:diciendo|y\s+dile|que)\s+(.+)$/,
    ) ||
    lower.match(
      /\b(?:redacta|escribe|borra(?:dor)?)\s+(?:un\s+)?(?:correo|mail|email)\s+(?:a\s+)?([a-z0-9.@_\-]+)?\s*(?:diciendo|sobre|con|:)?\s*(.+)$/,
    );
  if (mail) {
    const to = (mail[1] || "").trim();
    const body = (mail[2] || "").trim();
    if (body.length >= 2) {
      return {
        type: "day_mail_draft",
        to: to.includes("@") ? to : to ? `${to}@icloud.com` : "",
        subject: "Desde MORI",
        body,
      };
    }
  }

  if (
    /\b(resumen|como va el dia|cómo va el día|que tengo hoy|qué tengo hoy)\b/.test(
      lower,
    )
  ) {
    return { type: "day_summary" };
  }

  if (/\b(descansa|descansar|para el enfoque|sal(?:ir)? del enfoque|deja el foco)\b/.test(lower)) {
    return { type: "day_rest" };
  }

  // Focus
  if (
    /\b(enfoca(?:te)?|enfoque|focus|pomodoro|concentra(?:te)?)\b/.test(lower)
  ) {
    const mins = parseMinutes(lower) ?? 25;
    const labelMatch = lower.match(
      /(?:para|en)\s+(.+)$/,
    );
    const label = labelMatch?.[1]?.trim() || "Enfoque";
    return { type: "day_focus", minutes: mins, label: label.slice(0, 40) };
  }

  // Timer
  if (/\b(temporizador|timer|cuenta\s+atras|alarma\s+de)\b/.test(lower)) {
    const mins = parseMinutes(lower) ?? 5;
    return { type: "day_timer", minutes: mins, label: `Timer ${mins} min` };
  }

  // Habits
  if (
    /\b(registra|anota|apunta|suma|marque|marca|cumple|hábito|habito)\b/.test(
      lower,
    ) &&
    /\b(agua|vaso|lectura|leer|ejercicio|mover|meditar|meditacion)\b/.test(lower)
  ) {
    if (/\bagua|vaso/.test(lower)) return { type: "day_habit", habit: "agua" };
    if (/\bleer|lectura/.test(lower)) return { type: "day_habit", habit: "lectura" };
    if (/\bejerc|mover/.test(lower)) return { type: "day_habit", habit: "moverse" };
    if (/\bmedit/.test(lower)) return { type: "day_habit", habit: "meditar" };
  }
  if (/\b(un vaso|vaso de agua|\+1 agua)\b/.test(lower)) {
    return { type: "day_habit", habit: "agua" };
  }

  // Tasks
  const task =
    lower.match(
      /\b(?:anota|apunta|anade|añade|crea)\s+(?:una\s+)?tarea\s*(?:de|para|:)?\s*(.+)$/,
    ) ||
    lower.match(/\btarea\s*:\s*(.+)$/) ||
    lower.match(/\b(?:anota|apunta)\s+(?:que\s+)?(?:tengo\s+que\s+)?(.+)$/);
  if (
    task?.[1] &&
    !/\b(recordatorio|en\s+telegram|en\s+notas)\b/.test(task[1]) &&
    (/\btarea\b/.test(lower) ||
      /\b(?:anota|apunta)\s+(?:una\s+)?tarea\b/.test(lower))
  ) {
    return { type: "day_task", title: task[1].trim().slice(0, 120) };
  }
  if (/\b(?:anota|apunta)\s+una\s+tarea\s+(.+)$/.test(lower)) {
    const m = lower.match(/\b(?:anota|apunta)\s+una\s+tarea\s+(.+)$/);
    if (m?.[1]) return { type: "day_task", title: m[1].trim().slice(0, 120) };
  }

  return null;
}
