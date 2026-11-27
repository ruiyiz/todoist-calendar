import { addDays, format } from "date-fns";
import type {
  CommandStatus,
  Project,
  Section,
  SyncCommand,
  SyncResponse,
  Task,
} from "./todoist";
import { writeBlockers } from "../deps";

const d = (offset: number) => format(addDays(new Date(), offset), "yyyy-MM-dd");
const at = (offset: number, hm: string) => `${d(offset)}T${hm}:00`;

export const projects: Project[] = [
  {
    id: "p1",
    name: "Inbox",
    color: "charcoal",
    child_order: 0,
    inbox_project: true,
  },
  { id: "p2", name: "Work", color: "blue", child_order: 1 },
  { id: "p3", name: "Home", color: "green", child_order: 2 },
  {
    id: "p4",
    name: "Garden",
    color: "lime_green",
    child_order: 0,
    parent_id: "p3",
  },
];

export const sections: Section[] = [
  { id: "s1", project_id: "p2", name: "Reading", section_order: 1 },
  { id: "s2", project_id: "p2", name: "Admin", section_order: 2 },
];

const base = {
  description: "",
  labels: [],
  checked: false,
  duration: null,
  section_id: null,
  child_order: 0,
};
export const tasks: Task[] = [
  {
    ...base,
    id: "t1",
    content: "Write quarterly review",
    project_id: "p2",
    priority: 4,
    due: { date: at(0, "10:00"), is_recurring: false },
    duration: { amount: 90, unit: "minute" },
  },
  {
    ...base,
    id: "t2",
    content: "Pay electricity bill",
    project_id: "p3",
    priority: 3,
    due: { date: d(1), is_recurring: false },
  },
  {
    ...base,
    id: "t3",
    content: "Team standup",
    project_id: "p2",
    priority: 1,
    due: {
      date: at(0, "09:30"),
      is_recurring: true,
      string: "every weekday at 9:30",
    },
  },
  {
    ...base,
    id: "t4",
    content: "Call dentist",
    project_id: "p1",
    priority: 2,
    due: { date: d(3), is_recurring: false },
  },
  {
    ...base,
    id: "t5",
    content: "Plan weekend trip",
    project_id: "p3",
    priority: 1,
    due: null,
  },
  {
    ...base,
    id: "t6",
    content: "Read design doc",
    project_id: "p2",
    section_id: "s1",
    priority: 2,
    due: null,
  },
  {
    ...base,
    id: "t8",
    content: "Expense report",
    project_id: "p2",
    section_id: "s2",
    priority: 1,
    due: null,
  },
  {
    ...base,
    id: "t9",
    content: "Sketch roadmap",
    project_id: "p2",
    priority: 3,
    due: null,
  },
  {
    ...base,
    id: "t10",
    content: "Prune roses",
    project_id: "p4",
    priority: 1,
    due: null,
  },
  {
    ...base,
    id: "t12",
    content: "Submit timesheet",
    project_id: "p2",
    priority: 2,
    due: { date: d(-1), is_recurring: false },
    checked: true,
    completed_at: new Date(Date.now() - 86400000).toISOString(),
  },
  {
    ...base,
    id: "t11",
    content: "Sort mail",
    project_id: "p1",
    priority: 1,
    due: null,
  },
  {
    ...base,
    id: "t7",
    content: "1:1 with manager",
    project_id: "p2",
    priority: 1,
    due: { date: at(2, "14:00"), is_recurring: false },
    duration: { amount: 30, unit: "minute" },
  },
  // Subtasks: two levels under an unscheduled parent, and one under a
  // scheduled parent (shown under a context line in the sidebar).
  ...(
    [
      ["t13", "Collect themes", "t9", 0],
      ["t14", "Draft milestones", "t9", 1],
      ["t15", "Review with team", "t14", 0],
      ["t16", "Gather metrics", "t1", 0],
    ] as const
  ).map(([id, content, parent_id, child_order]): Task => ({
    ...base,
    id,
    content,
    parent_id,
    child_order,
    project_id: "p2",
    priority: 1,
    due: null,
  })),
];

// Sample dependencies: same-project chain, cross-project ghosts, a completed
// blocker (t12), a schedule violation (t1 before t4) and an invalid recurring link.
const deps: Record<string, string[]> = {
  t1: ["t6", "t4"],
  t7: ["t1", "t12"],
  t9: ["t7", "t2"],
  t8: ["t3"],
  t5: ["t2"],
};
for (const [id, blockers] of Object.entries(deps)) {
  const t = tasks.find((x) => x.id === id)!;
  t.description = writeBlockers(
    t.description,
    blockers.map((b) => ({
      id: b,
      title: tasks.find((x) => x.id === b)!.content,
    })),
  );
}

let version = 0;
const changed = new Map<string, number>();

function touch(t: Task) {
  changed.set(t.id, ++version);
}

function apply(cmd: SyncCommand): CommandStatus {
  const t = tasks.find((x) => x.id === cmd.args.id);
  if (!t) return { error: "Item not found" };
  if (cmd.type === "item_close") {
    t.checked = true;
    t.completed_at = new Date().toISOString();
  } else if (cmd.type === "item_uncomplete") {
    t.checked = false;
    t.completed_at = null;
  } else {
    const { due, duration, description } = cmd.args as {
      due?: { date: string } | null;
      duration?: Task["duration"];
      description?: string;
    };
    if (description !== undefined) t.description = description;
    if (due !== undefined)
      t.due = due ? { is_recurring: false, date: due.date } : null;
    if (duration !== undefined) t.duration = duration;
  }
  touch(t);
  return "ok";
}

export function sync(token: string, commands: SyncCommand[]): SyncResponse {
  const sync_status = Object.fromEntries(
    commands.map((c) => [c.uuid, apply(c)]),
  );
  const full = token === "*";
  const since = full ? 0 : Number(token);
  return {
    sync_token: String(version),
    full_sync: full,
    items: full
      ? tasks.filter((t) => !t.checked)
      : tasks.filter((t) => (changed.get(t.id) ?? 0) > since),
    projects: full ? projects : [],
    sections: full ? sections : [],
    sync_status,
  };
}
