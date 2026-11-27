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
  LINK_ERROR,
  checkLink,
  depsFor,
  linkedDescription,
  type LinkOp,
} from "./deps";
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

export function useDeps() {
  const items = useStore().data?.items;
  return items ? depsFor(items) : null;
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

type CommandSpec<V> = {
  build: (v: V, store: Store) => Command[];
  touched: (v: V) => string[];
  patch: (items: Map<string, Task>, v: V) => void;
  onSettled?: (qc: QueryClient) => void;
  // Sync before building commands so they apply to the server's latest state.
  presync?: boolean;
  // Mutations sharing a scope run one at a time.
  scope?: string;
};

// Optimistically patch the store, send commands, and on failure restore only
// the items the patch touched (unless the server delta already replaced them).
function useCommand<V>(spec: CommandSpec<V>) {
  const qc = useQueryClient();
  return useMutation({
    scope: spec.scope ? { id: spec.scope } : undefined,
    mutationFn: async (v: V) => {
      if (spec.presync) await runCommands(qc, []);
      const store = qc.getQueryData<Store>(storeKey);
      if (!store) throw new Error("Tasks are not loaded yet");
      const commands = spec.build(v, store);
      if (commands.length) await runCommands(qc, commands);
    },
    onMutate: async (v: V) => {
      await qc.cancelQueries({ queryKey: storeKey });
      const prev = qc.getQueryData<Store>(storeKey);
      if (!prev) return;
      const items = new Map(prev.items);
      spec.patch(items, v);
      qc.setQueryData<Store>(storeKey, { ...prev, items });
      const ids = spec.touched(v);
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
    onSettled: () => spec.onSettled?.(qc),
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
  return useCommand<RescheduleVars>({
    build: ({ task, move, durationMinutes }) => {
      const args: Record<string, unknown> = {
        id: task.id,
        due: dueArg(task, move),
      };
      if (durationMinutes !== undefined)
        args.duration = durationArg(durationMinutes);
      return [{ type: "item_update", args }];
    },
    touched: ({ task }) => [task.id],
    patch: (items, { task, move, durationMinutes }) => {
      const moved = applyMove(task, move);
      items.set(
        task.id,
        durationMinutes === undefined
          ? moved
          : { ...moved, duration: durationArg(durationMinutes) },
      );
    },
  });
}

export function useComplete() {
  return useCommand<Task>({
    build: (task) => [{ type: "item_close", args: { id: task.id } }],
    touched: (task) => [task.id],
    patch: (items, task) => items.delete(task.id),
    onSettled: (qc) => qc.invalidateQueries({ queryKey: completedKey }),
  });
}

// Add or remove one "blocked by" link. Syncs first so the block is rewritten
// on top of the latest description, and re-checks the link against it.
export function useLinkEdit() {
  return useCommand<LinkOp>({
    presync: true,
    scope: "links",
    build: (op, { items }) => {
      if (op.op === "add") {
        const err = checkLink(items, op.from, op.to);
        if (err) throw new Error(LINK_ERROR[err]);
      }
      // The optimistic patch may already hold this text, so always send it.
      const description =
        linkedDescription(items, op) ?? items.get(op.to)!.description;
      return [{ type: "item_update", args: { id: op.to, description } }];
    },
    touched: (op) => [op.to],
    patch: (items, op) => {
      const description = linkedDescription(items, op);
      const t = items.get(op.to);
      if (t && description !== null) items.set(op.to, { ...t, description });
    },
  });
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
