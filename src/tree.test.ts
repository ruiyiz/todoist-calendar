import { expect, test } from "bun:test";
import type { Task } from "./server/todoist";
import { taskTree, type TreeNode } from "./tree";

const task = (id: string, parent_id: string | null = null, child_order = 0) =>
  ({ id, content: id, parent_id, child_order }) as Task;

const shape = (ns: TreeNode[]): unknown =>
  ns.map((n) => (n.kids.length ? { [n.id]: shape(n.kids) } : n.id));

test("nests subtasks under parents in child order", () => {
  const list = [
    task("p", null, 1),
    task("b", "p", 1),
    task("a", "p", 0),
    task("a1", "a"),
    task("q", null, 0),
  ];
  expect(shape(taskTree(list))).toEqual(["q", { p: [{ a: ["a1"] }, "b"] }]);
});

test("groups subtasks of an absent parent under a context node", () => {
  const items = new Map([["s", task("s", null, 5)]]);
  const roots = taskTree([task("x", "s", 1), task("y", "s", 0)], items);
  expect(shape(roots)).toEqual([{ "ctx:s": ["y", "x"] }]);
  expect(roots[0].parent?.id).toBe("s");
});

test("unknown parents leave the subtask at the top level", () => {
  expect(shape(taskTree([task("x", "gone")], new Map()))).toEqual(["x"]);
});
