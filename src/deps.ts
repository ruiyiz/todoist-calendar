import { addDays, parseISO } from "date-fns";
import type { Task } from "./server/todoist";
import { taskDateTime, taskDay, taskMinutes, ymd } from "./lib";

export type Blocker = { id: string; title: string };

const MARKER = /^\s*Blocked by:\s*$/;
const ITEM = /^\s*[-*]\s+/;
const LINK =
  /\[(.*)\]\(https:\/\/app\.todoist\.com\/app\/task\/(?:[\w-]*-)?([A-Za-z0-9]+)\)/;

export const taskUrl = (id: string) => `https://app.todoist.com/app/task/${id}`;

type Parts = { before: string; items: string[]; after: string };

// The block is the last "Blocked by:" line plus the list items right under it.
function split(description: string): Parts | null {
  const lines = description.split("\n");
  let at = lines.length - 1;
  while (at >= 0 && !MARKER.test(lines[at])) at--;
  if (at < 0) return null;
  let end = at + 1;
  const items: string[] = [];
  for (; end < lines.length; end++) {
    const l = lines[end];
    if (ITEM.test(l)) items.push(l);
    else if (l.trim()) break;
  }
  let head = lines.slice(0, at);
  while (head.length && !head[head.length - 1].trim()) head.pop();
  if (head.length && head[head.length - 1].trim() === "---") head.pop();
  return {
    before: head.join("\n").trimEnd(),
    items,
    after: lines.slice(end).join("\n").trim(),
  };
}

export function parseBlockers(description: string | null | undefined) {
  const parts = description ? split(description) : null;
  const out: Blocker[] = [];
  for (const line of parts?.items ?? []) {
    const m = LINK.exec(line);
    if (m && !out.some((b) => b.id === m[2]))
      out.push({ id: m[2], title: m[1] });
  }
  return out;
}

const linkText = (title: string) =>
  title
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim() || "task";

export function writeBlockers(description: string, blockers: Blocker[]) {
  const parts = split(description) ?? {
    before: description.trimEnd(),
    items: [],
    after: "",
  };
  const unique = [...new Map(blockers.map((b) => [b.id, b])).values()];
  const list = unique.map((b) => `- [${linkText(b.title)}](${taskUrl(b.id)})`);
  const block = list.length ? `---\n\nBlocked by:\n\n${list.join("\n")}` : "";
  return [parts.before, block, parts.after].filter(Boolean).join("\n\n");
}

export type InvalidReason = "self" | "subtask" | "recurring";
export type EdgeState = "active" | "done" | "invalid";
export type Edge = {
  from: string;
  to: string;
  title: string;
  state: EdgeState;
  reason?: InvalidReason;
};
export type Graph = {
  edges: Edge[];
  in: Map<string, Edge[]>;
  out: Map<string, Edge[]>;
  blocked: Set<string>;
};

const isSubtask = (t: Task) => !!t.parent_id;
const isRecurring = (t: Task) => !!t.due?.is_recurring;

function nodeProblem(t: Task): InvalidReason | undefined {
  if (isSubtask(t)) return "subtask";
  if (isRecurring(t)) return "recurring";
}

function push(map: Map<string, Edge[]>, key: string, e: Edge) {
  const list = map.get(key);
  if (list) list.push(e);
  else map.set(key, [e]);
}

export function buildGraph(items: Map<string, Task>): Graph {
  const g: Graph = {
    edges: [],
    in: new Map(),
    out: new Map(),
    blocked: new Set(),
  };
  for (const t of items.values()) {
    const blockers = parseBlockers(t.description);
    if (!blockers.length) continue;
    const toProblem = nodeProblem(t);
    for (const { id, title } of blockers) {
      const b = items.get(id);
      const reason: InvalidReason | undefined =
        id === t.id ? "self" : (toProblem ?? (b && nodeProblem(b)));
      const state: EdgeState = reason ? "invalid" : b ? "active" : "done";
      const e: Edge = { from: id, to: t.id, title, state, reason };
      g.edges.push(e);
      push(g.in, t.id, e);
      push(g.out, id, e);
      if (state === "active") g.blocked.add(t.id);
    }
  }
  return g;
}

// True when adding from -> to would close a loop, i.e. `to` already reaches `from`.
export function wouldCycle(g: Graph, from: string, to: string) {
  if (from === to) return true;
  const seen = new Set<string>();
  const stack = [to];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === from) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of g.out.get(id) ?? [])
      if (e.state !== "invalid") stack.push(e.to);
  }
  return false;
}

export type LinkError = InvalidReason | "missing" | "duplicate" | "cycle";

export function linkError(
  g: Graph,
  items: Map<string, Task>,
  from: string,
  to: string,
): LinkError | null {
  if (from === to) return "self";
  const a = items.get(from);
  const b = items.get(to);
  if (!a || !b) return "missing";
  const problem = nodeProblem(a) ?? nodeProblem(b);
  if (problem) return problem;
  if (g.in.get(to)?.some((e) => e.from === from)) return "duplicate";
  if (wouldCycle(g, from, to)) return "cycle";
  return null;
}

function blockerEnd(t: Task) {
  const dt = taskDateTime(t);
  if (dt) {
    const at = dt.getTime() + taskMinutes(t) * 60_000;
    return { day: ymd(new Date(at)), at };
  }
  const days = t.duration?.unit === "day" ? t.duration.amount : 1;
  return { day: ymd(addDays(parseISO(taskDay(t)!), days - 1)), at: null };
}

// A dependent may share its blocker's last day unless both are timed and it
// starts before the blocker ends.
export function violations(g: Graph, items: Map<string, Task>) {
  return g.edges.filter((e) => {
    if (e.state !== "active") return false;
    const b = items.get(e.from)!;
    const d = items.get(e.to)!;
    const dDay = taskDay(d);
    if (!dDay || !taskDay(b)) return false;
    const end = blockerEnd(b);
    if (dDay !== end.day) return dDay < end.day;
    const dt = taskDateTime(d);
    return end.at !== null && !!dt && dt.getTime() < end.at;
  });
}

export type LinkOp = { op: "add" | "remove"; from: string; to: string };

// The dependent's description after applying op, or null when nothing changes.
// Titles of blockers still in the store are refreshed.
export function linkedDescription(
  items: Map<string, Task>,
  { op, from, to }: LinkOp,
): string | null {
  const t = items.get(to);
  if (!t) throw new Error("Task not found");
  const current = parseBlockers(t.description).map((b) => ({
    id: b.id,
    title: items.get(b.id)?.content ?? b.title,
  }));
  const next =
    op === "add"
      ? [...current, { id: from, title: items.get(from)?.content ?? from }]
      : current.filter((b) => b.id !== from);
  const description = writeBlockers(t.description, next);
  return description === t.description ? null : description;
}

// linkError against the store as if from -> to did not exist yet, so an
// optimistically applied link doesn't count as a duplicate of itself.
export function checkLink(
  items: Map<string, Task>,
  from: string,
  to: string,
): LinkError | null {
  const t = items.get(to);
  if (!t) return "missing";
  const without = new Map(items);
  without.set(to, {
    ...t,
    description: writeBlockers(
      t.description,
      parseBlockers(t.description).filter((b) => b.id !== from),
    ),
  });
  return linkError(buildGraph(without), without, from, to);
}

export const LINK_ERROR: Record<LinkError, string> = {
  self: "A task can't block itself.",
  missing: "That task isn't available.",
  subtask: "Only top-level tasks can have dependencies.",
  recurring: "Recurring tasks can't have dependencies.",
  duplicate: "Those tasks are already linked.",
  cycle: "That link would create a cycle.",
};

export type Role = "self" | "blocker" | "dependent";

// The hovered task plus its direct, non-invalid blockers and dependents.
export function related(g: Graph, id: string) {
  const roles = new Map<string, Role>();
  for (const e of g.in.get(id) ?? [])
    if (e.state !== "invalid") roles.set(e.from, "blocker");
  for (const e of g.out.get(id) ?? [])
    if (e.state !== "invalid") roles.set(e.to, "dependent");
  if (roles.size) roles.set(id, "self");
  return roles;
}

export type Deps = {
  graph: Graph;
  // Dependent id -> blockers it is scheduled too early for.
  violated: Map<string, string[]>;
};

const cache = new WeakMap<Map<string, Task>, Deps>();

// One graph per store snapshot, shared by every caller.
export function depsFor(items: Map<string, Task>): Deps {
  let d = cache.get(items);
  if (!d) {
    const graph = buildGraph(items);
    const violated = new Map<string, string[]>();
    for (const e of violations(graph, items))
      violated.set(e.to, [...(violated.get(e.to) ?? []), e.from]);
    d = { graph, violated };
    cache.set(items, d);
  }
  return d;
}
