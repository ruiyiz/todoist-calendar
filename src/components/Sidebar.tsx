import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Project, Section, Task } from "../server/todoist";
import { colorHex, orderedProjects, type DropTarget } from "../lib";
import { Droppable } from "./Droppable";
import { SidePanel } from "./Shell";
import { TaskCard } from "./TaskCard";
import { useStore } from "../data";
import { taskTree, type TreeNode as Node } from "../tree";

type Props = {
  title: string;
  tasks: Task[];
  projects: Map<string, Project>;
  sections: Section[];
  card: (t: Task) => ReactNode;
  placeholder: string;
  empty: string;
  controls?: ReactNode;
  // Group under collapsible project heads; off for a single-project list.
  byProject?: boolean;
  dropTarget?: DropTarget;
};

type Group = {
  project: Project | undefined;
  path: string;
  loose: Task[];
  sections: { section: Section; tasks: Task[] }[];
  count: number;
};

function buildGroups(
  tasks: Task[],
  projects: Map<string, Project>,
  sections: Section[],
) {
  const byProject = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!byProject.has(t.project_id)) byProject.set(t.project_id, []);
    byProject.get(t.project_id)!.push(t);
  }
  const sectionsByProject = new Map<string, Section[]>();
  for (const s of sections) {
    if (!sectionsByProject.has(s.project_id))
      sectionsByProject.set(s.project_id, []);
    sectionsByProject.get(s.project_id)!.push(s);
  }
  const byOrder = (a: Task, b: Task) => a.child_order - b.child_order;

  const make = (
    project: Project | undefined,
    path: string,
    list: Task[],
  ): Group => {
    const secs = (project ? (sectionsByProject.get(project.id) ?? []) : [])
      .slice()
      .sort((a, b) => a.section_order - b.section_order);
    const known = new Set(secs.map((s) => s.id));
    return {
      project,
      path,
      loose: list
        .filter((t) => !t.section_id || !known.has(t.section_id))
        .sort(byOrder),
      sections: secs
        .map((section) => ({
          section,
          tasks: list.filter((t) => t.section_id === section.id).sort(byOrder),
        }))
        .filter((s) => s.tasks.length),
      count: list.length,
    };
  };

  const groups: Group[] = [];
  for (const { project, path } of orderedProjects(projects)) {
    const list = byProject.get(project.id);
    if (list?.length) groups.push(make(project, path, list));
    byProject.delete(project.id);
  }
  const orphans = [...byProject.values()].flat();
  if (orphans.length) groups.push(make(undefined, "Other", orphans));
  return groups;
}

const COLLAPSED_KEY = "sidebar-collapsed";

// Side panel listing tasks as cards under collapsible project and section
// heads. Collapse state is shared by every panel.
export function TaskPanel({
  title,
  tasks,
  projects,
  sections,
  card,
  placeholder,
  empty,
  controls,
  byProject = true,
  dropTarget,
}: Props) {
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    try {
      const saved = localStorage.getItem(COLLAPSED_KEY);
      if (saved) setCollapsed(new Set(JSON.parse(saved)));
    } catch {}
  }, []);
  const needle = q.trim().toLowerCase();
  const items = useStore().data?.items;
  const sectionName = useMemo(
    () => new Map(sections.map((s) => [s.id, s.name])),
    [sections],
  );

  const shown = needle
    ? tasks.filter((t) =>
        [
          t.content,
          projects.get(t.project_id)?.name,
          t.section_id && sectionName.get(t.section_id),
        ].some((v) => v && v.toLowerCase().includes(needle)),
      )
    : tasks;
  const groups = useMemo(
    () => buildGroups(shown, projects, sections),
    [shown, projects, sections],
  );

  const update = (fn: (next: Set<string>) => void) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      fn(next);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {}
      return next;
    });
  const toggle = (key: string) =>
    update((next) => (next.has(key) ? next.delete(key) : next.add(key)));

  const sectionKeys = groups.flatMap((g) =>
    g.sections.map(({ section }) => `s:${section.id}`),
  );
  const allSectionsCollapsed =
    sectionKeys.length > 0 && sectionKeys.every((k) => collapsed.has(k));
  const toggleAllSections = () =>
    update((next) =>
      sectionKeys.forEach((k) =>
        allSectionsCollapsed ? next.delete(k) : next.add(k),
      ),
    );

  const tree = (n: Node): ReactNode => {
    const head = n.task ? (
      card(n.task)
    ) : (
      <div className="tree__context" title="Parent task (not in this list)">
        {n.parent?.content}
      </div>
    );
    if (!n.kids.length) return <div key={n.id}>{head}</div>;
    const key = `t:${n.id}`;
    const open = !!needle || !collapsed.has(key);
    return (
      <div key={n.id} className="tree">
        {head}
        <button
          className="tree__toggle"
          onClick={() => toggle(key)}
          aria-expanded={open}
        >
          <span className="group__chevron">{open ? "▾" : "▸"}</span>
          {n.kids.length} subtask{n.kids.length === 1 ? "" : "s"}
        </button>
        {open && <div className="tree__kids">{n.kids.map(tree)}</div>}
      </div>
    );
  };

  return (
    <SidePanel
      title={title}
      count={tasks.length}
      search={q}
      onSearch={setQ}
      placeholder={placeholder}
      controls={controls}
      actions={
        sectionKeys.length > 0 &&
        !needle && (
          <button
            className="btn btn--quiet btn--sm"
            onClick={toggleAllSections}
          >
            {allSectionsCollapsed ? "Expand sections" : "Collapse sections"}
          </button>
        )
      }
    >
      <Body target={dropTarget}>
        {groups.map((g) => {
          const key = g.project?.id ?? "other";
          const open = !!needle || !collapsed.has(key);
          const content = (
            <>
              {taskTree(g.loose, items).map(tree)}
              {g.sections.map(({ section, tasks }) => {
                const sKey = `s:${section.id}`;
                const sOpen = !!needle || !collapsed.has(sKey);
                return (
                  <div key={section.id} className="group__section">
                    <button
                      className="group__section-name"
                      onClick={() => toggle(sKey)}
                      aria-expanded={sOpen}
                    >
                      <span className="group__chevron">
                        {sOpen ? "▾" : "▸"}
                      </span>
                      <span className="group__name">{section.name}</span>
                      <span className="count">{tasks.length}</span>
                    </button>
                    {sOpen && taskTree(tasks, items).map(tree)}
                  </div>
                );
              })}
            </>
          );
          if (!byProject)
            return (
              <div key={key} className="group__body group__body--flat">
                {content}
              </div>
            );
          return (
            <section key={key} className="group">
              <button
                className="group__head"
                onClick={() => toggle(key)}
                aria-expanded={open}
              >
                <span className="group__chevron">{open ? "▾" : "▸"}</span>
                <span
                  className="group__dot"
                  style={{ background: colorHex(g.project?.color) }}
                />
                <span className="group__name">{g.path}</span>
                <span className="count">{g.count}</span>
              </button>
              {open && <div className="group__body">{content}</div>}
            </section>
          );
        })}
        {groups.length === 0 && (
          <p className="empty">{needle ? "No matching tasks." : empty}</p>
        )}
      </Body>
    </SidePanel>
  );
}

function Body({
  target,
  children,
}: {
  target?: DropTarget;
  children: ReactNode;
}) {
  return target ? (
    <Droppable target={target} className="panel__body">
      {children}
    </Droppable>
  ) : (
    <div className="panel__body">{children}</div>
  );
}

// The calendar's panel: tasks without a due date. Dropping here clears one.
export function Sidebar({
  tasks,
  projects,
  sections,
}: {
  tasks: Task[];
  projects: Map<string, Project>;
  sections: Section[];
}) {
  return (
    <TaskPanel
      title="Unscheduled"
      tasks={tasks}
      projects={projects}
      sections={sections}
      placeholder="Filter tasks, projects, sections"
      empty="Drop here to clear a due date."
      dropTarget={{ kind: "unscheduled" }}
      card={(t) => (
        <TaskCard
          key={t.id}
          task={t}
          project={projects.get(t.project_id)}
          hideProject
          hideSubtask
        />
      )}
    />
  );
}
