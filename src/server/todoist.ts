import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import * as mock from "./mock";

const API = "https://api.todoist.com/api/v1";

export type Due = {
  date: string;
  datetime?: string | null;
  string?: string;
  is_recurring: boolean;
  timezone?: string | null;
};

export type Task = {
  id: string;
  content: string;
  description: string;
  project_id: string;
  section_id: string | null;
  parent_id?: string | null;
  child_order: number;
  priority: number;
  labels: string[];
  due: Due | null;
  duration: { amount: number; unit: "minute" | "day" } | null;
  checked: boolean;
  completed_at?: string | null;
};

export type Project = {
  id: string;
  name: string;
  color: string;
  parent_id?: string | null;
  child_order: number;
  inbox_project?: boolean;
};

export type Section = {
  id: string;
  project_id: string;
  name: string;
  section_order: number;
};

const MOCK = process.env.TODOIST_MOCK === "1";

function token() {
  const t = process.env.TODOIST_API_TOKEN;
  if (!t) throw new Error("TODOIST_API_TOKEN is not set. Add it to .env");
  return t;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token()}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!res.ok) throw new Error(`Todoist ${res.status}: ${await res.text()}`);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function paginate<T>(
  path: string,
  params: Record<string, string> = {},
  key: "results" | "items" = "results",
) {
  const out: T[] = [];
  let cursor: string | null = null;
  do {
    const qs = new URLSearchParams({ ...params, limit: "200" });
    if (cursor) qs.set("cursor", cursor);
    const page: Record<typeof key, T[]> & { next_cursor: string | null } =
      await api(`${path}?${qs}`);
    out.push(...page[key]);
    cursor = page.next_cursor;
  } while (cursor);
  return out;
}

const RESOURCES = ["items", "projects", "sections"];

export type SyncItem = Task & { is_deleted?: boolean };
export type SyncProject = Project & {
  is_deleted?: boolean;
  is_archived?: boolean;
};
export type SyncSection = Section & {
  is_deleted?: boolean;
  is_archived?: boolean;
};

export type CommandStatus = "ok" | { error: string; error_code?: number };

export type SyncResponse = {
  sync_token: string;
  full_sync: boolean;
  items?: SyncItem[];
  projects?: SyncProject[];
  sections?: SyncSection[];
  sync_status?: Record<string, CommandStatus>;
};

const command = z.object({
  type: z.enum(["item_update", "item_close", "item_uncomplete"]),
  uuid: z.string(),
  args: z.record(z.string(), z.unknown()),
});

export type SyncCommand = z.infer<typeof command>;

export const sync = createServerFn({ method: "POST" })
  .validator(
    z.object({ token: z.string(), commands: z.array(command).optional() }),
  )
  .handler(async ({ data }): Promise<SyncResponse> => {
    const commands = data.commands ?? [];
    if (MOCK) return mock.sync(data.token, commands);
    const body = new URLSearchParams({
      sync_token: data.token,
      resource_types: JSON.stringify(RESOURCES),
    });
    if (commands.length) body.set("commands", JSON.stringify(commands));
    return api<SyncResponse>("/sync", {
      method: "POST",
      body,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
  });

export const fetchCompleted = createServerFn({ method: "GET" })
  .validator(
    z.object({ since: z.string().datetime(), until: z.string().datetime() }),
  )
  .handler(async ({ data }) => {
    if (MOCK) return mock.tasks.filter((t) => t.checked);
    return paginate<Task>(
      "/tasks/completed/by_completion_date",
      { since: data.since, until: data.until },
      "items",
    );
  });
