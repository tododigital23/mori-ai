/**
 * Execute Troko-Desk day commands (tasks, focus, habits, tidy, mail draft).
 */

import { invoke } from "@tauri-apps/api/core";
import { flashIslandAlert, flashIslandOk } from "./islandFlash";
import {
  activeTimers,
  addTask,
  bumpHabit,
  clearTimer,
  daySummaryLine,
  getPendingMail,
  getPendingTidy,
  getTidyUndo,
  loadDay,
  setPendingMail,
  setPendingTidy,
  setTidyUndo,
  startTimer,
} from "./store";
import type { PendingTidyMove } from "./types";
import type { DayVoiceCommand } from "./voiceDay";

export type DayHandlerResult = {
  handled: boolean;
  spoken: string;
};

async function confirmTidy(): Promise<DayHandlerResult> {
  const pending = await getPendingTidy();
  if (!pending?.length) {
    return { handled: true, spoken: "No hay ordenación pendiente." };
  }
  const applied = await invoke<PendingTidyMove[]>("apply_desktop_tidy", {
    moves: pending,
  });
  await setTidyUndo(applied);
  await setPendingTidy(null);
  await flashIslandOk("Ordenado");
  return {
    handled: true,
    spoken: `Listo. Moví ${applied.length} archivo${applied.length === 1 ? "" : "s"} a Documentos/Organizado. Di “deshacer escritorio” si quieres revertir.`,
  };
}

async function confirmMail(): Promise<DayHandlerResult> {
  const mail = await getPendingMail();
  if (!mail) {
    return { handled: false, spoken: "" };
  }
  // Opens Mail compose — never sends
  await invoke<string>("draft_mail", {
    to: mail.to,
    subject: mail.subject,
    body: mail.body,
  });
  await setPendingMail(null);
  await flashIslandOk("Borrador");
  return {
    handled: true,
    spoken:
      "Abrí el borrador en Mail. Revísalo y envíalo tú — yo no envío correos sola.",
  };
}

export async function runDayCommand(
  cmd: DayVoiceCommand,
): Promise<DayHandlerResult> {
  switch (cmd.type) {
    case "day_task": {
      const t = await addTask(cmd.title);
      await flashIslandOk("Anotado");
      return { handled: true, spoken: `Anotado: ${t.title}.` };
    }
    case "day_timer": {
      const t = await startTimer(cmd.label, cmd.minutes, "timer");
      await flashIslandOk(`${cmd.minutes} min`);
      return {
        handled: true,
        spoken: `Temporizador de ${cmd.minutes} minutos. Te aviso.`,
      };
    }
    case "day_focus": {
      const mins = cmd.minutes || 25;
      await startTimer(cmd.label || "Enfoque", mins, "focus");
      await flashIslandOk("Enfoque");
      return {
        handled: true,
        spoken: `Enfoque ${mins} minutos. Cuando termine, descansa un poco.`,
      };
    }
    case "day_rest": {
      const day = await loadDay();
      const focus = day.timers.filter((t) => t.kind === "focus" || t.kind === "break");
      for (const t of focus) await clearTimer(t.id);
      await startTimer("Descanso", 5, "break");
      await flashIslandOk("Descanso");
      return { handled: true, spoken: "Descansa cinco minutos." };
    }
    case "day_habit": {
      const { habit, completedGoal } = await bumpHabit(cmd.habit);
      await flashIslandOk(habit.name);
      const line = completedGoal
        ? `¡Meta de ${habit.name} cumplida! Racha ${habit.streak}.`
        : `${habit.name}: ${habit.count} de ${habit.goal}.`;
      return { handled: true, spoken: line };
    }
    case "day_summary": {
      const line = await daySummaryLine();
      await flashIslandOk("Hoy");
      return { handled: true, spoken: line };
    }
    case "day_tidy_preview": {
      const moves = await invoke<PendingTidyMove[]>("preview_desktop_tidy");
      if (!moves.length) {
        await flashIslandOk("Limpio");
        return {
          handled: true,
          spoken: "El Escritorio ya está ordenado. No hay archivos sueltos.",
        };
      }
      await setPendingTidy(moves);
      const sample = moves
        .slice(0, 4)
        .map((m) => m.name)
        .join(", ");
      await flashIslandAlert("¿Ordeno?");
      return {
        handled: true,
        spoken: `Puedo mover ${moves.length} archivo${moves.length === 1 ? "" : "s"} a Documentos/Organizado (nunca borro). Ejemplos: ${sample}. Di sí para aplicar, o no para cancelar.`,
      };
    }
    case "day_tidy_confirm":
      return confirmTidy();
    case "day_tidy_undo": {
      const undo = await getTidyUndo();
      if (!undo.length) {
        return { handled: true, spoken: "No hay nada que deshacer." };
      }
      const msg = await invoke<string>("undo_desktop_tidy", { moves: undo });
      await setTidyUndo([]);
      await flashIslandOk("Deshecho");
      return { handled: true, spoken: msg };
    }
    case "day_tidy_cancel": {
      await setPendingTidy(null);
      await flashIslandOk("Cancelado");
      return { handled: true, spoken: "Cancelado. No moví nada." };
    }
    case "day_mail_draft": {
      await setPendingMail({
        to: cmd.to,
        subject: cmd.subject,
        body: cmd.body,
      });
      await flashIslandAlert("¿Borrador?");
      const toPart = cmd.to ? ` a ${cmd.to}` : "";
      return {
        handled: true,
        spoken: `Borrador listo${toPart}: ${cmd.body.slice(0, 80)}. Di sí para abrirlo en Mail (no lo envío), o no para cancelar.`,
      };
    }
    case "day_mail_confirm": {
      const r = await confirmMail();
      if (r.handled) return r;
      return { handled: true, spoken: "No hay borrador de correo pendiente." };
    }
    case "day_mail_cancel": {
      await setPendingMail(null);
      await flashIslandOk("Cancelado");
      return { handled: true, spoken: "Borrador cancelado." };
    }
    case "day_confirm_pending": {
      const mail = await getPendingMail();
      if (mail) {
        const r = await confirmMail();
        if (r.handled) return r;
      }
      const tidy = await getPendingTidy();
      if (tidy?.length) return confirmTidy();
      // Don't swallow conversational “sí”
      return { handled: false, spoken: "" };
    }
    case "day_cancel_pending": {
      const mail = await getPendingMail();
      const tidy = await getPendingTidy();
      if (!mail && !tidy?.length) {
        return { handled: false, spoken: "" };
      }
      await setPendingMail(null);
      await setPendingTidy(null);
      await flashIslandOk("Cancelado");
      return { handled: true, spoken: "Cancelado." };
    }
    default:
      return { handled: false, spoken: "" };
  }
}

/** Island countdown line for active focus/timer. */
export async function islandTimerLabel(): Promise<string> {
  const timers = await activeTimers();
  const t = timers.find((x) => x.kind === "focus") || timers[0];
  if (!t) return "";
  const left = Math.max(0, t.endsAt - Date.now());
  const m = Math.floor(left / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const prefix = t.kind === "focus" ? "Focus" : t.kind === "break" ? "Rest" : "Timer";
  return `${prefix} ${m}:${pad(s)}`;
}
