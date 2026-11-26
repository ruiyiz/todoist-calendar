import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { addDays, startOfDay } from "date-fns";
import { useMemo } from "react";
import {
  fetchCompleted,
  sync,
  type Project,
  type SyncCommand,
  type Task,
} from "./server/todoist";
import { applyMove, taskDay, ymd, type Move } from "./lib";
import {
  dueArg,
  failures,
  mergeSync,
  normalizeTask,
  type Store,
} from "./store";

export const storeKey = ["store"] as const;
export const completedKey = ["completed"] as const;

type Command = Omit<SyncCommand, "uuid">;

async function runCommands(qc: QueryClient, commands: Command[]) {
  const token = qc.getQueryData<Store>(storeKey)?.token ?? "*";
  const res = await sync({
    data: {
      token,
      commands: commands.map((c) => ({ ...c, uuid: crypto.randomUUID() })),
    },
  });
  qc.setQueryData<Store>(storeKey, (s) => mergeSync(s, res));
  const errs = failures(res.sync_status);
  if (errs.length) throw new Error(errs.join("; "));
}

export function useStore() {
  const qc = useQueryClient();
  return useQuery({
    queryKey: storeKey,
    queryFn: async () => {
      const token = qc.getQueryData<Store>(storeKey)?.token ?? "*";
      const res = await sync({ data: { token } });
      return mergeSync(qc.getQueryData<Store>(storeKey), res);
    },
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}

export function useTasks(start: Date, end: Date) {
  const q = useStore();
  const s = ymd(start);
  const e = ymd(end);
  const data = useMemo(() => {
    if (!q.data) return undefined;
    const scheduled: Task[] = [];
    const unscheduled: Task[] = [];
    for (const t of q.data.items.values()) {
      const day = taskDay(t);
      if (!day) unscheduled.push(t);
      else if (day >= s && day <= e) scheduled.push(t);
    }
    return { scheduled, unscheduled };
  }, [q.data?.items, s, e]);
  return { data, isFetching: q.isFetching, error: q.error };
}

const noProjects = new Map<string, Project>();

export function useProjects() {
  return useStore().data?.projects ?? noProjects;
}

export function useSections() {
  const sections = useStore().data?.sections;
  return useMemo(() => Array.from(sections?.values() ?? []), [sections]);
}

export function useCompleted(start: Date, end: Date, enabled: boolean) {
  const since = startOfDay(start).toISOString();
  const until = startOfDay(addDays(end, 1)).toISOString();
  return useQuery({
    queryKey: [...completedKey, since, until],
    queryFn: async () =>
      (await fetchCompleted({ data: { since, until } })).map(normalizeTask),
    enabled,
    placeholderData: (prev) => prev,
  });
}

// Optimistically patch the store, send commands, and on failure restore only
// the items the patch touched (unless the server delta already replaced them).
function useCommand<V>(
  build: (v: V) => Command[],
  touched: (v: V) => string[],
  patch: (items: Map<string, Task>, v: V) => void,
  onSettled?: (qc: QueryClient) => void,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => runCommands(qc, build(v)),
    onMutate: async (v: V) => {
      await qc.cancelQueries({ queryKey: storeKey });
      const prev = qc.getQueryData<Store>(storeKey);
      if (!prev) return;
      const items = new Map(prev.items);
      patch(items, v);
      qc.setQueryData<Store>(storeKey, { ...prev, items });
      const ids = touched(v);
      return {
        ids,
        before: ids.map((id) => prev.items.get(id)),
        after: ids.map((id) => items.get(id)),
      };
    },
    onError: (_e, _v, ctx) => {
      if (!ctx) return;
      qc.setQueryData<Store>(storeKey, (s) => {
        if (!s) return s;
        const items = new Map(s.items);
        ctx.ids.forEach((id, i) => {
          if (items.get(id) !== ctx.after[i]) return;
          const b = ctx.before[i];
          if (b) items.set(id, b);
          else items.delete(id);
        });
        return { ...s, items };
      });
    },
    onSettled: () => onSettled?.(qc),
  });
}

export type RescheduleVars = {
  task: Task;
  move: Move;
  durationMinutes?: number | null;
};

const durationArg = (minutes: number | null) =>
  minutes ? { amount: minutes, unit: "minute" as const } : null;

export function useReschedule() {
  return useCommand<RescheduleVars>(
    ({ task, move, durationMinutes }) => {
      const args: Record<string, unknown> = {
        id: task.id,
        due: dueArg(task, move),
      };
      if (durationMinutes !== undefined)
        args.duration = durationArg(durationMinutes);
      return [{ type: "item_update", args }];
    },
    ({ task }) => [task.id],
    (items, { task, move, durationMinutes }) => {
      const moved = applyMove(task, move);
      items.set(
        task.id,
        durationMinutes === undefined
          ? moved
          : { ...moved, duration: durationArg(durationMinutes) },
      );
    },
  );
}

export function useComplete() {
  return useCommand<Task>(
    (task) => [{ type: "item_close", args: { id: task.id } }],
    (task) => [task.id],
    (items, task) => items.delete(task.id),
    (qc) => qc.invalidateQueries({ queryKey: completedKey }),
  );
}

export function useReopen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (task: Task) =>
      runCommands(qc, [{ type: "item_uncomplete", args: { id: task.id } }]),
    onMutate: async (task: Task) => {
      await qc.cancelQueries({ queryKey: completedKey });
      const snapshot = qc.getQueriesData<Task[]>({ queryKey: completedKey });
      qc.setQueriesData<Task[]>({ queryKey: completedKey }, (d) =>
        d?.filter(
          (t) => !(t.id === task.id && t.completed_at === task.completed_at),
        ),
      );
      return { snapshot };
    },
    onError: (_e, _t, ctx) =>
      ctx?.snapshot.forEach(([k, d]) => qc.setQueryData(k, d)),
    onSettled: () => qc.invalidateQueries({ queryKey: completedKey }),
  });
}
