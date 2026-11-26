import { describe, expect, test } from "bun:test";
import type { Task } from "./server/todoist";
import { buildGraph, violations, writeBlockers } from "./deps";
import { layout, projectView } from "./graphView";

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id,
  content: `Task ${id}`,
  description: "",
  project_id: "p1",
  section_id: null,
  child_order: 0,
  priority: 1,
  labels: [],
  due: null,
  duration: null,
  checked: false,
  ...extra,
});
const blockedBy = (...ids: string[]) =>
  writeBlockers(
    "",
    ids.map((id) => ({ id, title: `Link ${id}` })),
  );
const allDay = (date: string) => ({ date, is_recurring: false });

// p1: a -> b, x(p2) -> b, gone(done) -> b, b -> y(p2); c and z are unlinked.
const items = new Map(
  [
    task("a", { due: allDay("2026-11-30") }),
    task("b", {
      due: allDay("2026-11-27"),
      description: blockedBy("a", "x", "gone"),
    }),
    task("c"),
    task("x", { project_id: "p2" }),
    task("y", { project_id: "p2", description: blockedBy("b") }),
    task("z", { project_id: "p2" }),
  ].map((t) => [t.id, t]),
);
const g = buildGraph(items);
const view = (pins: string[] = []) =>
  projectView(items, g, "p1", pins, new Set(violations(g, items)));

describe("projectView", () => {
  test("includes edges touching the project and their endpoints", () => {
    const v = view();
    expect(v.edges.map((e) => `${e.from}>${e.to}`).sort()).toEqual([
      "a>b",
      "b>y",
      "gone>b",
      "x>b",
    ]);
    const kinds = Object.fromEntries(v.nodes.map((n) => [n.id, n.kind]));
    expect(kinds).toEqual({
      a: "local",
      b: "local",
      x: "ghost",
      y: "ghost",
      gone: "done",
    });
  });

  test("orders local, then ghost, then done", () => {
    const order = view().nodes.map((n) => n.kind);
    expect(order).toEqual(
      [...order].sort(
        (p, q) =>
          ["local", "ghost", "done"].indexOf(p) -
          ["local", "ghost", "done"].indexOf(q),
      ),
    );
  });

  test("done nodes take their title from the link text", () => {
    expect(view().nodes.find((n) => n.id === "gone")?.title).toBe("Link gone");
  });

  test("flags blocked and violated dependents", () => {
    const b = view().nodes.find((n) => n.id === "b")!;
    expect(b.blocked).toBe(true);
    expect(b.violated).toBe(true);
    expect(view().edges.find((e) => e.from === "a")?.violated).toBe(true);
    expect(view().nodes.find((n) => n.id === "a")?.violated).toBe(false);
  });

  test("pins add project tasks only", () => {
    const ids = view(["c", "z"]).nodes.map((n) => n.id);
    expect(ids).toContain("c");
    expect(ids).not.toContain("z");
    expect(view(["c"]).nodes.find((n) => n.id === "c")?.pinned).toBe(true);
  });
});

test("layout places blockers left of dependents", () => {
  const v = view(["c"]);
  const pos = layout(
    v.nodes.map((n) => n.id),
    v.edges,
  );
  expect(pos.size).toBe(v.nodes.length);
  expect(pos.get("a")!.x).toBeLessThan(pos.get("b")!.x);
  expect(pos.get("b")!.x).toBeLessThan(pos.get("y")!.x);
});
