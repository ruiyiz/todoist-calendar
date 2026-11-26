import { describe, expect, test } from "bun:test";
import type { SyncItem, SyncResponse, Task } from "./server/todoist";
import { dueArg, failures, mergeSync, normalizeTask } from "./store";
import { taskDay } from "./lib";

const task = (id: string, extra: Partial<SyncItem> = {}): SyncItem => ({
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

const res = (extra: Partial<SyncResponse>): SyncResponse => ({
  sync_token: "t1",
  full_sync: false,
  ...extra,
});

describe("normalizeTask", () => {
  test("splits floating datetime out of date", () => {
    const t = normalizeTask(
      task("a", { due: { date: "2026-11-26T10:00:00", is_recurring: false } }),
    );
    expect(t.due?.date).toBe("2026-11-26");
    expect(t.due?.datetime).toBe("2026-11-26T10:00:00");
    expect(taskDay(t)).toBe("2026-11-26");
  });

  test("leaves all-day tasks untouched", () => {
    const t = task("a", { due: { date: "2026-11-26", is_recurring: false } });
    expect(normalizeTask(t)).toBe(t);
  });
});

describe("mergeSync", () => {
  const full = mergeSync(
    undefined,
    res({
      full_sync: true,
      items: [task("a"), task("b")],
      projects: [{ id: "p1", name: "P", color: "red", child_order: 0 }],
      sections: [],
    }),
  );

  test("full sync builds the store", () => {
    expect([...full.items.keys()]).toEqual(["a", "b"]);
    expect(full.projects.size).toBe(1);
    expect(full.token).toBe("t1");
  });

  test("delta upserts, removes checked and deleted items", () => {
    const next = mergeSync(
      full,
      res({
        sync_token: "t2",
        items: [
          task("a", { content: "renamed" }),
          task("b", { checked: true }),
          task("c"),
          task("d", { is_deleted: true }),
        ],
      }),
    );
    expect(next.items.get("a")?.content).toBe("renamed");
    expect(next.items.has("b")).toBe(false);
    expect(next.items.has("c")).toBe(true);
    expect(next.items.has("d")).toBe(false);
    expect(next.token).toBe("t2");
  });

  test("empty delta keeps map identity", () => {
    const next = mergeSync(full, res({ sync_token: "t2", items: [] }));
    expect(next.items).toBe(full.items);
    expect(next.projects).toBe(full.projects);
  });

  test("full sync replaces stale entries", () => {
    const next = mergeSync(
      full,
      res({ full_sync: true, items: [task("z")], projects: [], sections: [] }),
    );
    expect([...next.items.keys()]).toEqual(["z"]);
  });

  test("archived projects drop out", () => {
    const next = mergeSync(
      full,
      res({
        projects: [
          {
            id: "p1",
            name: "P",
            color: "red",
            child_order: 0,
            is_archived: true,
          },
        ],
      }),
    );
    expect(next.projects.size).toBe(0);
  });
});

describe("dueArg", () => {
  const t = task("a") as Task;

  test("clears the due date", () => {
    expect(dueArg(t, { date: null, datetime: null })).toBeNull();
  });

  test("all-day move", () => {
    expect(dueArg(t, { date: "2026-11-27", datetime: null })).toEqual({
      date: "2026-11-27",
    });
  });

  test("timed move is floating local time", () => {
    const local = new Date(2026, 10, 27, 14, 30);
    expect(
      dueArg(t, { date: "2026-11-27", datetime: local.toISOString() }),
    ).toEqual({ date: "2026-11-27T14:30:00" });
  });

  test("fixed-timezone task stays fixed", () => {
    const fixed = task("b", {
      due: { date: "2026-11-26", is_recurring: false, timezone: "Asia/Tokyo" },
    });
    expect(
      dueArg(fixed, {
        date: "2026-11-27",
        datetime: "2026-11-27T05:30:00.000Z",
      }),
    ).toEqual({ date: "2026-11-27T05:30:00Z", timezone: "Asia/Tokyo" });
  });
});

test("failures collects command errors", () => {
  expect(failures({ a: "ok", b: { error: "nope" } })).toEqual(["nope"]);
  expect(failures(undefined)).toEqual([]);
});
