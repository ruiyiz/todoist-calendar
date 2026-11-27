import { describe, expect, test } from "bun:test";
import type { Task } from "./server/todoist";
import {
  buildGraph,
  checkLink,
  depsFor,
  linkError,
  linkedDescription,
  parseBlockers,
  related,
  violations,
  wouldCycle,
  writeBlockers,
} from "./deps";

const url = (id: string) => `https://app.todoist.com/app/task/${id}`;

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id,
  content: id,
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
    ids.map((id) => ({ id, title: id })),
  );

const store = (...tasks: Task[]) => new Map(tasks.map((t) => [t.id, t]));

describe("parseBlockers", () => {
  test("empty and missing descriptions", () => {
    expect(parseBlockers("")).toEqual([]);
    expect(parseBlockers(undefined)).toEqual([]);
    expect(parseBlockers("just notes")).toEqual([]);
  });

  test("reads ids and titles", () => {
    const d = `Notes\n\n---\n\nBlocked by:\n\n- [Write spec](${url("6Xabc")})\n- [Approve](${url("7Ydef")})`;
    expect(parseBlockers(d)).toEqual([
      { id: "6Xabc", title: "Write spec" },
      { id: "7Ydef", title: "Approve" },
    ]);
  });

  test("accepts slugged URLs, star bullets and no blank lines", () => {
    const d = `Blocked by:\n* [Spec](${url("write-the-spec-6Xabc")})`;
    expect(parseBlockers(d)).toEqual([{ id: "6Xabc", title: "Spec" }]);
  });

  test("dedupes and skips list items without task links", () => {
    const d = `Blocked by:\n\n- [A](${url("a1")})\n- plain note\n- [A again](${url("a1")})`;
    expect(parseBlockers(d).map((b) => b.id)).toEqual(["a1"]);
  });

  test("ignores task links outside the block", () => {
    const d = `See [other](${url("zz9")})\n\nBlocked by:\n\n- [A](${url("a1")})`;
    expect(parseBlockers(d).map((b) => b.id)).toEqual(["a1"]);
  });
});

describe("writeBlockers", () => {
  const spec = { id: "6Xabc", title: "Write spec" };

  test("adds a block to an empty description", () => {
    expect(writeBlockers("", [spec])).toBe(
      `---\n\nBlocked by:\n\n- [Write spec](${url("6Xabc")})`,
    );
  });

  test("appends after user text", () => {
    expect(writeBlockers("My notes\n", [spec])).toBe(
      `My notes\n\n---\n\nBlocked by:\n\n- [Write spec](${url("6Xabc")})`,
    );
  });

  test("replaces an existing block and keeps surrounding text", () => {
    const d = `Intro\n\n---\n\nBlocked by:\n\n- [Old](${url("old1")})\n\nTrailing note`;
    expect(writeBlockers(d, [spec])).toBe(
      `Intro\n\n---\n\nBlocked by:\n\n- [Write spec](${url("6Xabc")})\n\nTrailing note`,
    );
  });

  test("empty list removes block and separator", () => {
    const original = "Line one\n\nLine two";
    expect(writeBlockers(writeBlockers(original, [spec]), [])).toBe(original);
  });

  test("is idempotent and round-trips through parse", () => {
    const once = writeBlockers("Notes", [spec, { id: "b2", title: "B" }]);
    expect(writeBlockers(once, parseBlockers(once))).toBe(once);
  });

  test("keeps a user's own horizontal rule", () => {
    const d = "Part one\n\n---\n\nPart two";
    expect(writeBlockers(writeBlockers(d, [spec]), [])).toBe(d);
  });

  test("sanitizes link text", () => {
    const out = writeBlockers("", [
      { id: "a1", title: "Read [doc](https://x.y) and [z]\nnow" },
    ]);
    expect(parseBlockers(out)).toEqual([
      { id: "a1", title: "Read doc and z now" },
    ]);
  });
});

describe("buildGraph", () => {
  test("classifies edges and computes blocked", () => {
    const items = store(
      task("a"),
      task("b", { description: blockedBy("a", "gone") }),
      task("c", { description: blockedBy("gone") }),
    );
    const g = buildGraph(items);
    expect(g.edges.map((e) => [e.from, e.to, e.state])).toEqual([
      ["a", "b", "active"],
      ["gone", "b", "done"],
      ["gone", "c", "done"],
    ]);
    expect([...g.blocked]).toEqual(["b"]);
    expect(g.out.get("gone")?.length).toBe(2);
  });

  test("flags subtasks, recurring tasks and self edges", () => {
    const recurring = { date: "2026-11-26", is_recurring: true };
    const items = store(
      task("sub", { parent_id: "a" }),
      task("rec", { due: recurring }),
      task("a"),
      task("x", { description: blockedBy("sub") }),
      task("y", { description: blockedBy("rec") }),
      task("z", { description: blockedBy("z") }),
      task("s2", { parent_id: "a", description: blockedBy("a") }),
    );
    const reasons = Object.fromEntries(
      buildGraph(items).edges.map((e) => [e.to, [e.state, e.reason]]),
    );
    expect(reasons).toEqual({
      x: ["invalid", "subtask"],
      y: ["invalid", "recurring"],
      z: ["invalid", "self"],
      s2: ["invalid", "subtask"],
    });
    expect(buildGraph(items).blocked.size).toBe(0);
  });
});

describe("cycles and link guards", () => {
  // a -> b -> c
  const items = store(
    task("a"),
    task("b", { description: blockedBy("a") }),
    task("c", { description: blockedBy("b") }),
    task("d"),
    task("sub", { parent_id: "a" }),
  );
  const g = buildGraph(items);

  test("wouldCycle", () => {
    expect(wouldCycle(g, "c", "a")).toBe(true);
    expect(wouldCycle(g, "b", "a")).toBe(true);
    expect(wouldCycle(g, "a", "c")).toBe(false);
    expect(wouldCycle(g, "d", "a")).toBe(false);
    expect(wouldCycle(g, "d", "d")).toBe(true);
  });

  test("linkError", () => {
    expect(linkError(g, items, "a", "d")).toBeNull();
    expect(linkError(g, items, "a", "a")).toBe("self");
    expect(linkError(g, items, "a", "nope")).toBe("missing");
    expect(linkError(g, items, "sub", "d")).toBe("subtask");
    expect(linkError(g, items, "a", "b")).toBe("duplicate");
    expect(linkError(g, items, "c", "a")).toBe("cycle");
  });
});

describe("violations", () => {
  const allDay = (date: string) => ({ date, is_recurring: false });
  const timed = (date: string, time: string) => ({
    date,
    datetime: `${date}T${time}:00`,
    is_recurring: false,
  });
  const check = (b: Partial<Task>, d: Partial<Task>) => {
    const items = store(
      task("b", b),
      task("d", { ...d, description: blockedBy("b") }),
    );
    return violations(buildGraph(items), items).length > 0;
  };

  test("dependent before blocker", () => {
    expect(
      check({ due: allDay("2026-11-27") }, { due: allDay("2026-11-26") }),
    ).toBe(true);
  });

  test("same day all-day is fine", () => {
    expect(
      check({ due: allDay("2026-11-27") }, { due: allDay("2026-11-27") }),
    ).toBe(false);
    expect(
      check(
        { due: timed("2026-11-27", "10:00") },
        { due: allDay("2026-11-27") },
      ),
    ).toBe(false);
  });

  test("timed overlap on the same day", () => {
    const b = {
      due: timed("2026-11-27", "10:00"),
      duration: { amount: 60, unit: "minute" as const },
    };
    expect(check(b, { due: timed("2026-11-27", "10:30") })).toBe(true);
    expect(check(b, { due: timed("2026-11-27", "11:00") })).toBe(false);
  });

  test("multi-day blocker", () => {
    const b = {
      due: allDay("2026-11-27"),
      duration: { amount: 3, unit: "day" as const },
    };
    expect(check(b, { due: allDay("2026-11-28") })).toBe(true);
    expect(check(b, { due: allDay("2026-11-29") })).toBe(false);
  });

  test("undated ends never violate", () => {
    expect(check({ due: null }, { due: allDay("2026-11-26") })).toBe(false);
    expect(check({ due: allDay("2026-11-27") }, { due: null })).toBe(false);
  });
});

describe("linkedDescription", () => {
  const items = store(
    task("a", { content: "Alpha" }),
    task("b", { content: "Beta", description: "Notes" }),
    task("c", {
      description: writeBlockers("Keep me", [{ id: "a", title: "Old name" }]),
    }),
  );

  test("adds a link below user text", () => {
    expect(linkedDescription(items, { op: "add", from: "a", to: "b" })).toBe(
      `Notes\n\n---\n\nBlocked by:\n\n- [Alpha](${url("a")})`,
    );
  });

  test("adding an existing link changes nothing but stale titles", () => {
    const out = linkedDescription(items, { op: "add", from: "a", to: "c" });
    expect(parseBlockers(out!)).toEqual([{ id: "a", title: "Alpha" }]);
    const fresh = store(
      task("a", { content: "Alpha" }),
      task("c", { description: out! }),
    );
    expect(
      linkedDescription(fresh, { op: "add", from: "a", to: "c" }),
    ).toBeNull();
  });

  test("removing the last link restores the user text", () => {
    expect(linkedDescription(items, { op: "remove", from: "a", to: "c" })).toBe(
      "Keep me",
    );
  });

  test("removing a missing link is a no-op", () => {
    expect(
      linkedDescription(items, { op: "remove", from: "zz", to: "b" }),
    ).toBeNull();
  });

  test("throws for an unknown dependent", () => {
    expect(() =>
      linkedDescription(items, { op: "add", from: "a", to: "nope" }),
    ).toThrow();
  });
});

describe("checkLink", () => {
  // a -> b already stored, as after an optimistic add
  const items = store(
    task("a"),
    task("b", { description: blockedBy("a") }),
    task("c", { description: blockedBy("b") }),
  );

  test("ignores the link being checked", () => {
    expect(checkLink(items, "a", "b")).toBeNull();
  });

  test("still catches cycles through other links", () => {
    expect(checkLink(items, "c", "a")).toBe("cycle");
  });

  test("reports a missing dependent", () => {
    expect(checkLink(items, "a", "nope")).toBe("missing");
  });
});

describe("related", () => {
  // a -> b -> c, gone(done) -> b, sub(invalid) -> c
  const items = store(
    task("a"),
    task("b", { description: blockedBy("a", "gone") }),
    task("c", { description: blockedBy("b", "sub") }),
    task("sub", { parent_id: "a" }),
    task("lone"),
  );
  const g = buildGraph(items);

  test("direct blockers and dependents only", () => {
    expect(Object.fromEntries(related(g, "b"))).toEqual({
      a: "blocker",
      gone: "blocker",
      c: "dependent",
      b: "self",
    });
  });

  test("skips invalid links and unlinked tasks", () => {
    expect(Object.fromEntries(related(g, "c"))).toEqual({
      b: "blocker",
      c: "self",
    });
    expect(related(g, "lone").size).toBe(0);
  });

  test("a completed blocker still finds its dependents", () => {
    expect(related(g, "gone").get("b")).toBe("dependent");
  });
});

describe("depsFor", () => {
  test("caches per store and maps violations to dependents", () => {
    const items = store(
      task("b", { due: { date: "2026-11-27", is_recurring: false } }),
      task("d", {
        due: { date: "2026-11-26", is_recurring: false },
        description: blockedBy("b"),
      }),
    );
    const d = depsFor(items);
    expect(depsFor(items)).toBe(d);
    expect(Object.fromEntries(d.violated)).toEqual({ d: ["b"] });
    expect(depsFor(new Map(items))).not.toBe(d);
  });
});
