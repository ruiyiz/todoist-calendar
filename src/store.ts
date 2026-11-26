import { format } from "date-fns";
import type { Move } from "./lib";
import type {
  CommandStatus,
  Project,
  Section,
  SyncResponse,
  Task,
} from "./server/todoist";

export type Store = {
  token: string;
  items: Map<string, Task>;
  projects: Map<string, Project>;
  sections: Map<string, Section>;
};

// API v1 carries the time inside `due.date`; split it so `date` is always the day.
export function normalizeTask(t: Task): Task {
  if (!t.due || t.due.date.length <= 10) return t;
  return {
    ...t,
    due: {
      ...t.due,
      datetime: t.due.datetime ?? t.due.date,
      date: t.due.date.slice(0, 10),
    },
  };
}

function upsert<T extends { id: string }, R extends T>(
  map: Map<string, T>,
  rows: R[] | undefined,
  gone: (r: R) => boolean,
  norm: (r: R) => T = (r) => r,
) {
  if (!rows?.length) return map;
  const next = new Map(map);
  for (const r of rows) {
    if (gone(r)) next.delete(r.id);
    else next.set(r.id, norm(r));
  }
  return next;
}

export function mergeSync(cur: Store | undefined, res: SyncResponse): Store {
  const base: Store =
    res.full_sync || !cur
      ? {
          token: res.sync_token,
          items: new Map(),
          projects: new Map(),
          sections: new Map(),
        }
      : cur;
  return {
    token: res.sync_token,
    items: upsert(
      base.items,
      res.items,
      (r) => !!r.is_deleted || r.checked,
      normalizeTask,
    ),
    projects: upsert(
      base.projects,
      res.projects,
      (r) => !!r.is_deleted || !!r.is_archived,
    ),
    sections: upsert(
      base.sections,
      res.sections,
      (r) => !!r.is_deleted || !!r.is_archived,
    ),
  };
}

export function failures(status: Record<string, CommandStatus> = {}) {
  return Object.values(status).flatMap((s) => (s === "ok" ? [] : [s.error]));
}

// Floating time for ordinary tasks; fixed-timezone tasks keep their zone.
export function dueArg(task: Task, move: Move) {
  if (!move.date) return null;
  if (!move.datetime) return { date: move.date };
  const dt = new Date(move.datetime);
  if (task.due?.timezone)
    return {
      date: `${dt.toISOString().slice(0, 19)}Z`,
      timezone: task.due.timezone,
    };
  return { date: format(dt, "yyyy-MM-dd'T'HH:mm:ss") };
}
