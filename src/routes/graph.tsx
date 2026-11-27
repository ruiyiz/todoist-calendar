import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  type Connection,
  type Edge as FlowEdge,
  type EdgeChangeset,
  type Node,
  type NodeProps,
  useNodesInitialized,
  useReactFlow,
} from "@xyflow/react";
import flowCss from "@xyflow/react/dist/style.css?url";
import { format, parseISO } from "date-fns";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { z } from "zod";
import { useDeps, useLinkEdit, useSections, useStore } from "../data";
import { LINK_ERROR, linkError, taskUrl, violations } from "../deps";
import {
  NODE_H,
  NODE_W,
  layout,
  projectView,
  type ViewEdge,
  type ViewNode,
} from "../graphView";
import { colorHex, orderedProjects, taskDateTime } from "../lib";
import { PageHeader, Workspace } from "../components/Shell";
import { GraphPanel } from "../components/GraphPanel";
import { SubtaskMark } from "../components/TaskCard";
import type { Project, Task } from "../server/todoist";

const search = z.object({
  project: z.string().optional().catch(undefined),
  pins: z.array(z.string()).optional().catch(undefined),
});

export const Route = createFileRoute("/graph")({
  validateSearch: search,
  ssr: false,
  head: () => ({
    meta: [{ title: "Task Graph · Todoist Calendar" }],
    links: [{ rel: "stylesheet", href: flowCss }],
  }),
  component: () => (
    <ReactFlowProvider>
      <GraphPage />
    </ReactFlowProvider>
  ),
});

type NodeData = {
  view: ViewNode;
  project?: Project;
  focused: boolean;
  parent?: string;
  onUnpin?: () => void;
};
type TaskFlowNode = Node<NodeData, "task">;

const REASON = {
  self: "blocks itself",
  subtask: "subtasks can't have dependencies",
  recurring: "recurring tasks can't have dependencies",
};
const SHORT = { self: "self", subtask: "subtask", recurring: "recurring" };

function dueText(t: Task) {
  if (!t.due) return null;
  const dt = taskDateTime(t);
  return dt
    ? format(dt, "MMM d, HH:mm")
    : format(parseISO(t.due.date), "MMM d");
}

function TaskNode({ data }: NodeProps<TaskFlowNode>) {
  const { view, project, onUnpin, focused, parent } = data;
  const due = view.task && dueText(view.task);
  const status =
    view.kind === "done" ? "Done" : view.blocked ? "Blocked" : "Ready";
  return (
    <div
      className={[
        "gnode",
        `gnode--${view.kind}`,
        view.blocked && "gnode--blocked",
        view.violated && "gnode--violated",
        view.invalid && "gnode--invalid",
        focused && "gnode--focus",
      ]
        .filter(Boolean)
        .join(" ")}
      style={
        {
          "--project": colorHex(project?.color),
          width: NODE_W,
          height: NODE_H,
        } as CSSProperties
      }
      title={[
        view.title,
        parent && `Subtask of ${parent}`,
        view.violated && "Scheduled before a blocker finishes",
        view.invalid && `Invalid link: ${REASON[view.invalid]}`,
      ]
        .filter(Boolean)
        .join("\n")}
    >
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={view.kind !== "done"}
        isConnectableStart={false}
      />
      <div className="gnode__title">
        {parent && <SubtaskMark />}
        {view.title}
      </div>
      <div className="gnode__meta">
        <span
          className={`gnode__status gnode__status--${status.toLowerCase()}`}
        >
          {status}
        </span>
        {due && <span>{due}</span>}
        {view.violated && <span className="gnode__warn">⚠ early</span>}
        {view.invalid && <span className="gnode__warn">invalid</span>}
        {view.kind === "ghost" && project && (
          <span className="gnode__project">{project.name}</span>
        )}
      </div>
      {onUnpin && (
        <button
          className="gnode__unpin nodrag nopan"
          onClick={onUnpin}
          aria-label="Unpin"
        >
          ×
        </button>
      )}
      {view.kind !== "done" && (
        <a
          className="gnode__open nodrag nopan"
          href={taskUrl(view.id)}
          target="_blank"
          rel="noreferrer"
          aria-label="Open in Todoist"
        >
          ↗
        </a>
      )}
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={view.kind !== "done"}
        isConnectableEnd={false}
      />
    </div>
  );
}

const nodeTypes = { task: TaskNode };

const FIT = { padding: 32, maxZoom: 1 };

// Refit once nodes are measured and whenever the graph's shape changes.
function AutoFit({ shape }: { shape: string }) {
  const rf = useReactFlow();
  const ready = useNodesInitialized();
  useEffect(() => {
    if (ready) rf.fitView(FIT);
  }, [ready, shape]);
  return null;
}

const WARN = "#d1453b";
const arrow = (color?: string) => ({ type: MarkerType.ArrowClosed, color });

function edgeStyle(e: ViewEdge): Partial<FlowEdge> {
  if (e.state === "invalid")
    return {
      className: "gedge gedge--invalid",
      label: e.reason ? SHORT[e.reason] : "invalid",
      markerEnd: arrow(WARN),
    };
  if (e.state === "done")
    return { className: "gedge gedge--done", markerEnd: arrow() };
  if (e.violated)
    return {
      className: "gedge gedge--violated",
      label: "too early",
      markerEnd: arrow(WARN),
    };
  return { className: "gedge", markerEnd: arrow() };
}

function GraphPage() {
  const { project, pins = [] } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const store = useStore();
  const items = store.data?.items;
  const projects = store.data?.projects;

  const sections = useSections();
  const deps = useDeps();
  const graph = deps?.graph ?? null;
  const violated = useMemo(
    () => new Set(graph && items ? violations(graph, items) : []),
    [graph, items],
  );
  const ordered = useMemo(
    () => (projects ? orderedProjects(projects) : []),
    [projects],
  );
  const projectId = useMemo(() => {
    if (project && projects?.has(project)) return project;
    const dependents = new Map<string, number>();
    for (const e of graph?.edges ?? []) {
      const pid = items?.get(e.to)?.project_id;
      if (pid) dependents.set(pid, (dependents.get(pid) ?? 0) + 1);
    }
    const busiest = [...dependents].sort((a, b) => b[1] - a[1])[0]?.[0];
    return busiest ?? ordered[0]?.project.id;
  }, [project, projects, graph, items, ordered]);

  const view = useMemo(
    () =>
      items && graph && projectId
        ? projectView(items, graph, projectId, pins, violated)
        : { nodes: [], edges: [] },
    [items, graph, projectId, pins.join(","), violated],
  );

  const shape =
    view.nodes.map((n) => n.id).join(",") +
    "|" +
    view.edges.map((e) => `${e.from}>${e.to}`).join(",");
  const positions = useMemo(
    () =>
      layout(
        view.nodes.map((n) => n.id),
        view.edges,
      ),
    [shape],
  );

  const link = useLinkEdit();
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const validLink = (from: string | null, to: string | null) =>
    !!from && !!to && !!items && !!graph && !linkError(graph, items, from, to);

  const onConnect = ({ source, target }: Connection) => {
    if (!items || !graph) return;
    const err = linkError(graph, items, source, target);
    if (err) return setNotice(LINK_ERROR[err]);
    link.mutate(
      { op: "add", from: source, to: target },
      { onError: (e) => setNotice(`Couldn't add link: ${e.message}`) },
    );
  };

  const removeLink = (edgeId: string) => {
    const [from, to] = edgeId.split(">");
    setSelected(null);
    link.mutate(
      { op: "remove", from, to },
      { onError: (e) => setNotice(`Couldn't remove link: ${e.message}`) },
    );
  };

  const onEdgesChange = (changes: EdgeChangeset) => {
    for (const c of changes.toArray())
      if (c.type === "select")
        setSelected((cur) => (c.selected ? c.id : cur === c.id ? null : cur));
  };

  const setPins = (next: string[]) =>
    navigate({
      search: (prev) => ({ ...prev, pins: next.length ? next : undefined }),
    });

  const shown = new Set(view.nodes.map((n) => n.id));
  const linked = new Set(view.edges.flatMap((e) => [e.from, e.to]));
  const removable = new Set(pins.filter((p) => !linked.has(p)));

  const rf = useReactFlow();
  const [hovered, setHovered] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1500);
    return () => clearTimeout(t);
  }, [flash]);
  const focusNode = (id: string) => {
    const p = positions.get(id);
    if (!p) return;
    rf.setCenter(p.x + NODE_W / 2, p.y + NODE_H / 2, {
      zoom: Math.max(rf.getZoom(), 0.8),
      duration: 300,
    });
    setFlash(id);
  };
  const addPin = (id: string) => {
    if (!pins.includes(id)) setPins([...pins, id]);
    setFlash(id);
  };
  const nodes: TaskFlowNode[] = view.nodes.map((v) => ({
    id: v.id,
    type: "task",
    position: positions.get(v.id) ?? { x: 0, y: 0 },
    selectable: false,
    width: NODE_W,
    height: NODE_H,
    data: {
      view: v,
      project: v.task && projects?.get(v.task.project_id),
      focused: v.id === hovered || v.id === flash,
      parent: v.task?.parent_id
        ? (items?.get(v.task.parent_id)?.content ?? "another task")
        : undefined,
      onUnpin: removable.has(v.id)
        ? () => setPins(pins.filter((p) => p !== v.id))
        : undefined,
    },
  }));
  const edges: FlowEdge[] = view.edges.map((e) => ({
    id: `${e.from}>${e.to}`,
    source: e.from,
    target: e.to,
    selected: `${e.from}>${e.to}` === selected,
    ...edgeStyle(e),
  }));

  const counts = {
    blocked: view.nodes.filter((n) => n.kind === "local" && n.blocked).length,
    violated: view.nodes.filter((n) => n.violated).length,
  };

  return (
    <Workspace
      sidebar={
        <GraphPanel
          items={items ?? new Map()}
          projects={projects ?? new Map()}
          sections={sections}
          projectId={projectId}
          onProject={(id) => navigate({ search: { project: id } })}
          shown={shown}
          removable={removable}
          onAdd={addPin}
          onRemove={(id) => setPins(pins.filter((p) => p !== id))}
          onFocus={focusNode}
          onHover={setHovered}
        />
      }
    >
      <PageHeader
        title="Task Graph"
        busy={store.isFetching || link.isPending}
        actions={
          <>
            {selected && (
              <button onClick={() => removeLink(selected)}>Remove link</button>
            )}
            <span className="header__stat">
              {counts.blocked} blocked
              {counts.violated > 0 && (
                <span className="text-danger">
                  {" "}
                  · {counts.violated} scheduled too early
                </span>
              )}
            </span>
          </>
        }
      />
      {store.error && <div className="error">{store.error.message}</div>}
      <div className="graph-canvas">
        {notice && (
          <div className="graph-notice" role="status">
            {notice}
          </div>
        )}
        {view.nodes.length ? (
          <ReactFlow
            key={projectId}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            nodesDraggable={false}
            onConnect={onConnect}
            isValidConnection={(c) => validLink(c.source, c.target)}
            onConnectEnd={(_, st) => {
              if (st.isValid !== false || !st.fromNode || !st.toNode) return;
              const err =
                items && graph
                  ? linkError(graph, items, st.fromNode.id, st.toNode.id)
                  : null;
              if (err) setNotice(LINK_ERROR[err]);
            }}
            connectionRadius={40}
            onEdgesChange={onEdgesChange}
            onEdgesDelete={(es) => es.forEach((e) => removeLink(e.id))}
            deleteKeyCode={["Backspace", "Delete"]}
            onPaneClick={() => setSelected(null)}
            fitView
            fitViewOptions={FIT}
            minZoom={0.2}
          >
            <AutoFit shape={shape} />
            <Background gap={24} />
            <Controls showInteractive={false} />
            <div className="graph-hint">
              Drag from a task's right edge to another task: the first blocks
              the second. Select a link and press Delete to remove it.
            </div>
          </ReactFlow>
        ) : (
          <div className="graph-empty">
            {store.data
              ? "No dependencies in this project yet. Add tasks from the sidebar, then drag between them to link."
              : "Loading…"}
          </div>
        )}
      </div>
    </Workspace>
  );
}
