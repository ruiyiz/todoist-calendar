import type { Task } from "./server/todoist";

// Subtasks nest under their parent. A parent outside the list (scheduled,
// filtered out) shows as a context line so its subtasks keep their place.
export type TreeNode = {
  id: string;
  task?: Task;
  parent?: Task;
  kids: TreeNode[];
};

export function taskTree(list: Task[], items?: Map<string, Task>): TreeNode[] {
  const byOrder = (a: TreeNode, b: TreeNode) =>
    ((a.task ?? a.parent)?.child_order ?? 0) -
    ((b.task ?? b.parent)?.child_order ?? 0);
  const nodes = new Map<string, TreeNode>(
    list.map((t) => [t.id, { id: t.id, task: t, kids: [] }]),
  );
  const roots: TreeNode[] = [];
  const ghosts = new Map<string, TreeNode>();
  for (const t of list) {
    const node = nodes.get(t.id)!;
    const pid = t.parent_id;
    const parent = pid ? nodes.get(pid) : undefined;
    if (parent) parent.kids.push(node);
    else if (pid && items?.has(pid)) {
      let g = ghosts.get(pid);
      if (!g) {
        g = { id: `ctx:${pid}`, parent: items.get(pid), kids: [] };
        ghosts.set(pid, g);
        roots.push(g);
      }
      g.kids.push(node);
    } else roots.push(node);
  }
  const sort = (ns: TreeNode[]) => {
    ns.sort(byOrder);
    ns.forEach((n) => sort(n.kids));
    return ns;
  };
  return sort(roots);
}
