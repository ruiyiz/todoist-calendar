import { format, parseISO } from "date-fns";
import { useMemo, useState, type CSSProperties } from "react";
import type { Deps } from "../deps";
import { colorHex, orderedProjects, taskDateTime } from "../lib";
import type { Project, Section, Task } from "../server/todoist";
import { SidePanel } from "./Shell";
import { Lock } from "./TaskCard";

type Props = {
  items: Map<string, Task>;
  projects: Map<string, Project>;
  sections: Section[];
  deps: Deps | null;
  projectId: string | undefined;
  onProject: (id: string) => void;
  // Tasks currently drawn, and which of those only appear because pinned.
  shown: Set<string>;
  removable: Set<string>;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
  onFocus: (id: string) => void;
  onHover: (id: string | null) => void;
};

export const linkable = (t: Task) => !t.parent_id && !t.due?.is_recurring;

function dueText(t: Task) {
  if (!t.due) return null;
  const dt = taskDateTime(t);
  return dt ? format(dt, "MMM d HH:mm") : format(parseISO(t.due.date), "MMM d");
}

// The selected project's top-level tasks, grouped by section. Click a task to
// add it to the graph or jump to it.
export function GraphPanel({
  items,
  projects,
  sections,
  deps,
  projectId,
  onProject,
  shown,
  removable,
  onAdd,
  onRemove,
  onFocus,
  onHover,
}: Props) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const ordered = useMemo(() => orderedProjects(projects), [projects]);
  const project = projectId ? projects.get(projectId) : undefined;

  const tasks = useMemo(
    () =>
      [...items.values()]
        .filter((t) => t.project_id === projectId && linkable(t))
        .sort((a, b) => a.child_order - b.child_order),
    [items, projectId],
  );
  const visible = needle
    ? tasks.filter((t) => t.content.toLowerCase().includes(needle))
    : tasks;
  const groups = useMemo(() => {
    const secs = sections
      .filter((s) => s.project_id === projectId)
      .sort((a, b) => a.section_order - b.section_order);
    const known = new Set(secs.map((s) => s.id));
    return [
      {
        id: "",
        name: "",
        tasks: visible.filter((t) => !t.section_id || !known.has(t.section_id)),
      },
      ...secs.map((s) => ({
        id: s.id,
        name: s.name,
        tasks: visible.filter((t) => t.section_id === s.id),
      })),
    ].filter((g) => g.tasks.length);
  }, [visible, sections, projectId]);

  const row = (t: Task) => {
    const on = shown.has(t.id);
    const blocked = deps?.graph.blocked.has(t.id);
    const early = deps?.violated.has(t.id);
    const due = dueText(t);
    return (
      <div
        key={t.id}
        className={["trow", on && "is-shown", early && "is-violated"]
          .filter(Boolean)
          .join(" ")}
        onMouseEnter={() => on && onHover(t.id)}
        onMouseLeave={() => onHover(null)}
      >
        <button
          className="trow__main"
          onClick={() => (on ? onFocus(t.id) : onAdd(t.id))}
          title={on ? "Show in graph" : "Add to graph"}
        >
          <span className="trow__dot" />
          <span className="trow__title">
            {blocked && <Lock />}
            {t.content}
          </span>
          {due && <span className="trow__due">{due}</span>}
        </button>
        {!on && (
          <button
            className="btn btn--icon btn--quiet trow__act"
            onClick={() => onAdd(t.id)}
            aria-label="Add to graph"
            title="Add to graph"
          >
            +
          </button>
        )}
        {removable.has(t.id) && (
          <button
            className="btn btn--icon btn--quiet trow__act"
            onClick={() => onRemove(t.id)}
            aria-label="Remove from graph"
            title="Remove from graph"
          >
            ×
          </button>
        )}
      </div>
    );
  };

  return (
    <SidePanel
      title="Tasks"
      count={tasks.length}
      search={q}
      onSearch={setQ}
      placeholder="Filter tasks"
      controls={
        <label
          className="pselect"
          style={{ "--project": colorHex(project?.color) } as CSSProperties}
        >
          <span className="pselect__dot" />
          <select
            className="select"
            value={projectId ?? ""}
            onChange={(e) => onProject(e.target.value)}
            aria-label="Project"
          >
            {ordered.map(({ project: p, path }) => (
              <option key={p.id} value={p.id}>
                {path}
              </option>
            ))}
          </select>
        </label>
      }
    >
      <div
        className="panel__body"
        style={{ "--project": colorHex(project?.color) } as CSSProperties}
      >
        {groups.map((g) => (
          <section key={g.id} className="tgroup">
            {g.name && <h3 className="tgroup__name">{g.name}</h3>}
            {g.tasks.map(row)}
          </section>
        ))}
        {!groups.length && (
          <p className="empty">
            {needle ? "No matching tasks." : "No tasks in this project."}
          </p>
        )}
      </div>
    </SidePanel>
  );
}
