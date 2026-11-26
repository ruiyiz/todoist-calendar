import dagre from "@dagrejs/dagre";
import type { Task } from "./server/todoist";
import type { Edge, Graph, InvalidReason } from "./deps";

export type NodeKind = "local" | "ghost" | "done";

export type ViewNode = {
  id: string;
  kind: NodeKind;
  title: string;
  task?: Task;
  pinned: boolean;
  blocked: boolean;
  violated: boolean;
  invalid?: InvalidReason;
};

export type ViewEdge = Edge & { violated: boolean };

export type ProjectView = { nodes: ViewNode[]; edges: ViewEdge[] };

const RANK: Record<NodeKind, number> = { local: 0, ghost: 1, done: 2 };

// Edges touching the project, their endpoints, and pinned project tasks.
export function projectView(
  items: Map<string, Task>,
  g: Graph,
  projectId: string,
  pins: string[],
  violated: Set<Edge>,
): ProjectView {
  const inProject = (id: string) => items.get(id)?.project_id === projectId;
  const edges = g.edges
    .filter((e) => inProject(e.from) || inProject(e.to))
    .map((e) => ({ ...e, violated: violated.has(e) }));

  const titles = new Map<string, string>();
  for (const e of edges) {
    titles.set(e.to, items.get(e.to)?.content ?? e.to);
    titles.set(e.from, items.get(e.from)?.content ?? e.title);
  }
  const pinned = new Set(pins.filter(inProject));
  for (const id of pinned) titles.set(id, items.get(id)!.content);

  const nodes = [...titles].map(([id, title]): ViewNode => {
    const task = items.get(id);
    const own = edges.filter((e) => e.to === id || e.from === id);
    return {
      id,
      title,
      task,
      kind: !task ? "done" : task.project_id === projectId ? "local" : "ghost",
      pinned: pinned.has(id),
      blocked: g.blocked.has(id),
      violated: own.some((e) => e.violated && e.to === id),
      invalid: own.find((e) => e.state === "invalid")?.reason,
    };
  });
  nodes.sort(
    (a, b) =>
      RANK[a.kind] - RANK[b.kind] ||
      (a.task?.child_order ?? 0) - (b.task?.child_order ?? 0),
  );
  return { nodes, edges };
}

export const NODE_W = 230;
export const NODE_H = 68;

export function layout(
  nodeIds: string[],
  edges: { from: string; to: string }[],
) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: "LR",
    nodesep: 24,
    ranksep: 110,
    marginx: 16,
    marginy: 16,
  });
  g.setDefaultEdgeLabel(() => ({}));
  for (const id of nodeIds) g.setNode(id, { width: NODE_W, height: NODE_H });
  for (const e of edges)
    if (g.hasNode(e.from) && g.hasNode(e.to)) g.setEdge(e.from, e.to);
  dagre.layout(g);
  const out = new Map<string, { x: number; y: number }>();
  for (const id of nodeIds) {
    const n = g.node(id);
    out.set(id, { x: n.x - NODE_W / 2, y: n.y - NODE_H / 2 });
  }
  return out;
}
