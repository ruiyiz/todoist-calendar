import { useDraggable } from "@dnd-kit/core";
import { format, parseISO } from "date-fns";
import type { CSSProperties, ReactNode } from "react";
import type { Project, Task } from "../server/todoist";
import {
  PRIORITY_COLOR,
  colorHex,
  isDone,
  taskDateTime,
  taskKey,
} from "../lib";
import { useComplete, useDeps, useReopen, useStore } from "../data";
import { setHover, useHoverRole } from "../hover";

type Props = {
  task: Task;
  project?: Project;
  compact?: boolean;
  showTime?: boolean;
  style?: CSSProperties;
  overlay?: boolean;
  hideProject?: boolean;
  dense?: boolean;
  showDue?: boolean;
  // Outside the calendar: no dragging, a click handler, own hover handling,
  // an extra hover button, and a dimmed look for tasks not in view.
  fixed?: boolean;
  onSelect?: () => void;
  onHover?: (on: boolean) => void;
  accessory?: ReactNode;
  dim?: boolean;
  // Inside the side panel's tree, where nesting already shows it.
  hideSubtask?: boolean;
};

export function TaskCard({
  task,
  project,
  compact,
  showTime,
  style,
  overlay,
  hideProject,
  dense,
  showDue,
  fixed,
  onSelect,
  onHover,
  accessory,
  dim,
  hideSubtask,
}: Props) {
  const done = isDone(task);
  const recurring = !!task.due?.is_recurring;
  const canDrag = !done && !recurring && !overlay && !fixed;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: done ? taskKey(task) : task.id,
    data: { task },
    disabled: !canDrag,
  });
  const complete = useComplete();
  const reopen = useReopen();
  const dt = taskDateTime(task);
  const deps = useDeps();
  const items = useStore().data?.items;
  const parentId = hideSubtask ? null : task.parent_id;
  const parent = parentId
    ? (items?.get(parentId)?.content ?? "another task")
    : null;
  const role = useHoverRole(task.id);
  const g = deps?.graph;
  const blockers = done
    ? []
    : (g?.in.get(task.id) ?? []).filter((e) => e.state === "active");
  const early = done ? undefined : deps?.violated.get(task.id);
  const titleOf = (id: string) =>
    blockers.find((e) => e.from === id)?.title ?? id;
  const notes = [
    parent && `Subtask of ${parent}`,
    blockers.length > 0 &&
      `Blocked by: ${blockers.map((e) => e.title).join(", ")}`,
    early && `Scheduled before ${early.map(titleOf).join(", ")} finishes`,
  ].filter(Boolean);

  return (
    <div
      ref={overlay ? undefined : setNodeRef}
      {...(canDrag ? listeners : {})}
      {...(canDrag ? attributes : {})}
      className={[
        "task",
        compact && "task--compact",
        dense && "task--dense",
        isDragging && "task--ghost",
        overlay && "task--overlay",
        recurring && "task--locked",
        done && "task--done",
        early && "task--violated",
        role && `task--rel task--${role}`,
        fixed && "task--fixed",
        onSelect && "task--clickable",
        dim && "task--dim",
      ]
        .filter(Boolean)
        .join(" ")}
      style={
        { "--project": colorHex(project?.color), ...style } as CSSProperties
      }
      onMouseEnter={
        onHover
          ? () => onHover(true)
          : overlay || !g
            ? undefined
            : () => setHover(g, task.id)
      }
      onMouseLeave={
        onHover
          ? () => onHover(false)
          : overlay || !g
            ? undefined
            : () => setHover(null, null)
      }
      onClick={
        onSelect &&
        ((e) => {
          if (!(e.target as Element).closest("button, a")) onSelect();
        })
      }
      title={[
        done
          ? `${task.content}\nCompleted ${new Date(task.completed_at!).toLocaleString()}. Click the circle to reopen.`
          : recurring
            ? `${task.content}\nRecurring (${task.due?.string}). Reschedule in Todoist.`
            : task.content,
        ...notes,
      ].join("\n")}
    >
      <button
        className="task__check"
        style={{ borderColor: PRIORITY_COLOR[task.priority] }}
        aria-label={done ? "Reopen task" : "Complete task"}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => (done ? reopen.mutate(task) : complete.mutate(task))}
      />
      <div className="task__body">
        <span className="task__title">
          {parent && <SubtaskMark />}
          {blockers.length > 0 && <Lock />}
          {task.content}
        </span>
        {!compact && !dense && (
          <span className="task__meta">
            {showTime && dt && <span>{format(dt, "HH:mm")}</span>}
            {showDue && task.due && (
              <span className={early ? "text-danger" : undefined}>
                {format(
                  dt ?? parseISO(task.due.date),
                  dt ? "MMM d HH:mm" : "MMM d",
                )}
              </span>
            )}
            {recurring && <span aria-label="recurring">↻</span>}
            {project && !hideProject && (
              <span className="task__project">{project.name}</span>
            )}
          </span>
        )}
      </div>
      <a
        className="task__open"
        href={`https://app.todoist.com/app/task/${task.id}`}
        target="_blank"
        rel="noreferrer"
        onPointerDown={(e) => e.stopPropagation()}
        aria-label="Open in Todoist"
      >
        ↗
      </a>
      {accessory && <span className="task__acc">{accessory}</span>}
    </div>
  );
}

export function Lock() {
  return (
    <svg
      className="task__lock"
      viewBox="0 0 12 12"
      width="10"
      height="10"
      aria-label="Blocked"
    >
      <rect x="2" y="5.5" width="8" height="5.5" rx="1" fill="currentColor" />
      <path
        d="M4 5.5V4a2 2 0 0 1 4 0v1.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  );
}

export function SubtaskMark() {
  return (
    <span className="subtask-mark" aria-label="Subtask">
      ↳
    </span>
  );
}
