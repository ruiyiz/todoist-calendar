import { useMemo, type CSSProperties } from "react";
import { colorHex, orderedProjects } from "../lib";
import type { Project, Section, Task } from "../server/todoist";
import { TaskPanel } from "./Sidebar";
import { TaskCard } from "./TaskCard";

type Props = {
  items: Map<string, Task>;
  projects: Map<string, Project>;
  sections: Section[];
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

// The selected project's top-level tasks as cards under collapsible sections.
// Click a card to add it to the graph or jump to it.
export function GraphPanel({
  items,
  projects,
  sections,
  projectId,
  onProject,
  shown,
  removable,
  onAdd,
  onRemove,
  onFocus,
  onHover,
}: Props) {
  const ordered = useMemo(() => orderedProjects(projects), [projects]);
  const project = projectId ? projects.get(projectId) : undefined;
  const tasks = useMemo(
    () =>
      [...items.values()].filter(
        (t) => t.project_id === projectId && linkable(t),
      ),
    [items, projectId],
  );

  const card = (t: Task) => {
    const on = shown.has(t.id);
    return (
      <TaskCard
        key={t.id}
        task={t}
        project={project}
        hideProject
        showDue
        fixed
        dim={!on}
        onSelect={() => (on ? onFocus(t.id) : onAdd(t.id))}
        onHover={(h) => onHover(h && on ? t.id : null)}
        accessory={
          !on ? (
            <button
              className="btn btn--icon btn--quiet"
              onClick={() => onAdd(t.id)}
              aria-label="Add to graph"
              title="Add to graph"
            >
              +
            </button>
          ) : removable.has(t.id) ? (
            <button
              className="btn btn--icon btn--quiet"
              onClick={() => onRemove(t.id)}
              aria-label="Remove from graph"
              title="Remove from graph"
            >
              ×
            </button>
          ) : null
        }
      />
    );
  };

  return (
    <TaskPanel
      title="Tasks"
      tasks={tasks}
      projects={projects}
      sections={sections}
      byProject={false}
      placeholder="Filter tasks, sections"
      empty="No tasks in this project."
      card={card}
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
    />
  );
}
