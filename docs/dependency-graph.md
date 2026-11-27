# Task dependency graph

Finish-to-start dependencies between top-level Todoist tasks, stored in the tasks themselves, with a
per-project graph view and blocked/violation markers in the calendar. Performance and minimal Todoist
API usage are primary constraints.

## Decisions

- Edges live in the dependent task's description, one direction only ("blocked by"). The reverse
  direction is computed.
- Top-level tasks only (`parent_id == null`). Recurring tasks are not allowed as nodes.
- Finish-to-start only. No cycles.
- Graph view is per project. Edges may cross projects; foreign tasks render as ghost nodes.
- Schedule violations are warn-only in v1. No auto-shift.
- Reads and writes move to the Sync API (phase 0). Calendar reschedules, complete and reopen become
  sync commands.
- Store refreshes on window focus and every 60s while the page is visible.

## Description format

```md
<user's own description>

---

Blocked by:

- [Write spec](https://app.todoist.com/app/task/6Xabc123)
- [Get approval](https://app.todoist.com/app/task/6Ydef456)
```

The parser keys on the `Blocked by:` marker and the task ID in each URL. Link text is cosmetic and
refreshed on every rewrite. Only this block is replaced on write; user text is never touched. An empty
blocker list removes the block.

A blocker that is completed or no longer exists counts as satisfied. Its edge renders dimmed and stays
in the description until removed.

## Phase 0: Sync API store

Server (`src/server/todoist.ts`):

- `sync({ token, commands? })` posts to `/api/v1/sync` with
  `resource_types=["items","projects","sections"]` and returns the new `sync_token`, `full_sync`,
  items, projects, sections, `sync_status` and `temp_id_mapping`.
- Server stays stateless; the client holds `sync_token`.
- `fetchCompleted` stays on the REST completed endpoint.
- Mock mode emulates sync: full sync on `*`, deltas from a version counter, and applies commands.

Client (`src/data.ts`):

- Single `["store"]` query holding `{ token, items, projects, sections }` as maps. Deltas merge in;
  deleted and checked items drop out.
- Refetch on window focus and on a 60s interval while the page is visible. Date navigation costs no
  API calls.
- `useTasks(start, end)`, `useProjects`, `useSections` become selectors over the store and keep their
  current return shapes.
- Mutations send commands with the current token and merge the returned delta: one request per action.
  - reschedule: `item_update` with `due` and `duration`
  - complete: `item_close`
  - reopen: `item_uncomplete`
- Failures surface in `sync_status[uuid]` and roll back the optimistic patch.

## Phase 1: Edge model (`src/deps.ts`)

Pure functions with `bun test` coverage:

- `parseBlockers(description): { id, title }[]`. Reads the last `Blocked by:` block; accepts slugged
  task URLs (`/app/task/<slug>-<id>`) and `-` or `*` bullets; dedupes; skips list items without a task
  link.
- `writeBlockers(description, blockers)`: replaces only that block (and its `---` separator), keeps
  text before and after it, sanitizes link text. An empty list removes the block.
- `buildGraph(items)`: `{ edges, in, out, blocked }`. Each edge is `active`, `done` (blocker not in the
  active store: completed or deleted) or `invalid` (self, subtask or recurring endpoint). Only active
  edges mark a task blocked.
- `wouldCycle(graph, from, to)` and `linkError(graph, items, from, to)` (self, missing, subtask,
  recurring, duplicate, cycle) for phase 3 guards.
- `violations(graph, items)`: a dependent may share its blocker's last day unless both are timed and
  it starts before the blocker ends. Day-unit durations extend the blocker's end day.

## Phase 2: Graph route (read-only)

- Dependencies: `@xyflow/react` (v13), `@dagrejs/dagre` (v3).
- `/graph?project=<id>&pins=[...]`, now called Task Graph and reached from the app rail. Without
  `project`, defaults to the project with the most dependent tasks.
- `src/graphView.ts` (pure, tested): `projectView` picks edges touching the project, their endpoints
  and pinned project tasks. Nodes are `local`, `ghost` (other project, dashed) or `done` (blocker not
  in the store; title from the link text). `layout` runs dagre left to right.
- Node shows title, ready/blocked/done, due date, a project tag on ghosts, "⚠ early" for violations and
  an invalid marker. Edges: solid active, dashed dim done, red dashed invalid, red "too early" violation.
- Pinned tasks without edges get an unpin button. The side panel (originally an "Add task…" menu)
  lists the project's top-level, non-recurring tasks by section; clicking adds or focuses one.
- Read-only: nodes are not draggable, connectable or selectable. `.gnode` re-enables pointer events so
  links and buttons inside nodes work.
- Fit: React Flow v13 treats numeric `padding` as pixels. An `AutoFit` child refits once nodes are
  measured and whenever the graph's shape changes.

## Phase 3: Edge editing

- Drag from a node's right handle to another node's left handle: the first blocks the second. Done
  nodes can't connect. `isValidConnection` gives live feedback; a rejected drop shows why
  (`LINK_ERROR`) via `onConnectEnd`.
- Select a link and press Delete/Backspace, or use the "Remove link" button, to remove it. Done and
  invalid links can be removed the same way.
- `useLinkEdit` (in `src/data.ts`) takes one operation, `{ op: "add" | "remove", from, to }`:
  1. Optimistically rewrites the dependent's description in the store.
  2. Runs an incremental sync, so the block is rebuilt on the server's latest description. An edit
     made in Todoist meanwhile is kept, because the operation is re-applied on top of it.
  3. Re-checks the link (`checkLink`, which ignores the link itself) against the fresh store, then
     sends one `item_update` with the new description.
- Link edits share a mutation scope, so rapid edits run one at a time and never lose each other.
- Cost: 2 small requests per edit (pre-sync + command). Chosen over 1 because re-applying after the
  write would already have overwritten a concurrent Todoist edit.

## Phase 4: Calendar integration

- `TaskCard`: lock icon for unfinished blockers, red marker for violations.
- Hover highlights visible blockers and dependents.
- Done: the graph is built once per store snapshot (`depsFor`, cached by the items map) and shared by
  every card and the graph page. Hover state lives outside React (`hover.ts`), so a hover re-renders
  only the cards whose role changes; dimming the rest is a root attribute plus CSS. Highlights cover
  direct links only, including completed blockers still shown in the calendar.

## API budget

| Action              | Before        | After                   |
| ------------------- | ------------- | ----------------------- |
| Load app            | 4             | 1 full sync + completed |
| Navigate dates      | 2             | 0                       |
| Reschedule/complete | 1 + 2 refetch | 1                       |
| Add/remove edge     | n/a           | 2 (pre-sync + command)  |
| Refresh             | 2+            | 1 small delta           |
