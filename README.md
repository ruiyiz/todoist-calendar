# Todoist Calendar

A calendar for your Todoist tasks with drag and drop rescheduling. Month, two-month and week views,
a sidebar of unscheduled tasks, and changes that show up instantly while they sync to Todoist in the
background.

Built with [TanStack Start](https://tanstack.com/start), [TanStack Query](https://tanstack.com/query),
[dnd-kit](https://dndkit.com) and React 19. Your API token stays on the server: the browser talks only to
server functions, which proxy the [Todoist API v1](https://developer.todoist.com/api/v1/).

Tasks, projects and sections come from the Todoist Sync API: one full sync on load, then small
incremental syncs on window focus and every 60 seconds while the page is visible. Moving between dates
makes no API calls. Each reschedule, complete or reopen is a single sync request that also brings back
any other changes. Completed tasks still come from the REST completed endpoint.

## Features

- **Three views:** month, two months side by side, and a week view with an all-day row and a time grid.
  The view, date and toggles live in the URL, so any view can be bookmarked.
- **Drag and drop rescheduling** between days, time slots and the unscheduled sidebar (see below).
  Updates are optimistic and roll back if Todoist rejects them.
- **Unscheduled sidebar** grouping tasks without a due date by project and section, with a text filter.
  Projects and sections collapse individually or all at once. Subtasks nest under their parent with a
  collapsible "N subtasks" toggle; when the parent is scheduled (or filtered out), its name appears as
  an italic context line above its subtasks.
- **App shell**: a left rail switches between Calendar and Task Graph and holds the theme toggle. Each
  page has a side panel and a header built from the same parts. The rail remembers each module's
  project, filters and view, so switching back returns to where you were (the calendar date resets
  to today after a reload).
- **Resizable, collapsible side panel.** Drag its right edge to resize, down to 260px (double-click
  resets the width).
  Hide it with the panel button or the `[` key; bring it back the same way. Width and collapse state are
  remembered in the browser and shared by both pages.
- **Completed tasks** appear on the day they were completed and can be reopened.
- **Toolbar toggles** for completed tasks, weekends, and which projects show in the calendar.
- **Complete or reopen** a task by clicking its circle; open it in Todoist with the arrow.
- **Subtask glyph**: cards in the calendar and nodes in the Task Graph show ↳ before the title when the
  task is a subtask; the tooltip names the parent.
- **Light and dark themes**: follows the system until you pick one with the rail toggle, then remembers it.
- **Task Graph** (`/graph`): a per-project graph of which tasks block which. Blocked, ready and done
  states, cross-project tasks as dashed ghost nodes, and red warnings for tasks scheduled before their
  blocker finishes. The side panel picks the project and lists its top-level tasks as the same cards
  as the calendar, under the same collapsible sections. Tasks not in the graph are dashed: click a card
  to add it or jump to it, hover to highlight its node, × to take a pinned task off.
  Drag from a task's right edge to another task to link them; select a link and press Delete to remove
  it. Cycles, subtasks and recurring tasks are rejected.
  Dependencies live in each task's description (see below).
- **Dependencies in the calendar**: a lock on tasks with unfinished blockers, a red border and lock when a
  task is scheduled before a blocker finishes, and hovering a task outlines its direct blockers (amber)
  and dependents (blue) while dimming the rest. The tooltip names the blockers. Warnings only; nothing is
  moved automatically.
- **Mock mode** with in-memory sample data, for trying the app without a Todoist account.

## Getting started

Requires [Bun](https://bun.sh).

```sh
git clone https://github.com/ruiyiz/todoist-calendar.git
cd todoist-calendar
bun install
cp .env.example .env
```

Put your API token in `.env`. Find it in Todoist under Settings > Integrations > Developer.

```sh
TODOIST_API_TOKEN=your-token-here
```

Then start the dev server and open http://localhost:3000.

```sh
bun run dev
```

To try it without a token, run against sample data:

```sh
TODOIST_MOCK=1 bun run dev
```

## Scripts

| Command             | Description                                    |
| ------------------- | ---------------------------------------------- |
| `bun run dev`       | Dev server with hot reload on `127.0.0.1:3000` |
| `bun run build`     | Production build into `.output/`               |
| `bun run start`     | Serve the production build                     |
| `bun run typecheck` | Type check with `tsc`                          |
| `bun test`          | Unit tests                                     |

## Configuration

| Variable            | Description                                         |
| ------------------- | --------------------------------------------------- |
| `TODOIST_API_TOKEN` | Personal API token, required unless mock mode is on |
| `TODOIST_MOCK`      | Set to `1` to use in-memory sample data             |

## Drag and drop

| Drop target         | Effect                                                    |
| ------------------- | --------------------------------------------------------- |
| Month day cell      | Moves to that date, keeps time of day if the task has one |
| Week all-day row    | Moves to that date, clears the time                       |
| Week time grid      | Sets date and time (30 min slots, snapped to card top)    |
| Unscheduled sidebar | Clears the due date                                       |

Recurring tasks are not draggable, since setting a fixed date would drop the recurrence.

## Keyboard

| Key | Action               |
| --- | -------------------- |
| `[` | Show or hide sidebar |

## Dependencies

A task lists what blocks it in a block at the end of its Todoist description:

```md
---

Blocked by:

- [Write spec](https://app.todoist.com/app/task/6Xabc123)
```

Only top-level, non-recurring tasks take part. A blocker that is completed or deleted counts as done.
You can edit the block by hand in Todoist; the app rewrites only that block and leaves the rest of the
description alone. See `docs/dependency-graph.md` for the full design.

## Project layout

```
src/
  routes/index.tsx     Calendar page: toolbar, views, drag and drop wiring
  routes/__root.tsx    Document, theme script, rail
  routes/graph.tsx     Task Graph page: per-project graph (React Flow + dagre)
  components/Shell.tsx Rail, Workspace, SidePanel, PageHeader, icons
  components/          MonthView, WeekView, Sidebar (shared TaskPanel), GraphPanel, TaskCard, ProjectFilter, Droppable
  server/todoist.ts    Server functions that proxy the Todoist API (sync and completed tasks)
  server/mock.ts       Sample data for TODOIST_MOCK=1
  data.ts              TanStack Query hooks over the synced store, optimistic sync commands
  store.ts             Sync merge, due date normalization, command arguments
  deps.ts              "Blocked by" parsing and writing, graph, cycle and schedule checks
  graphView.ts         Per-project graph view and layout
  hover.ts             Shared hover state for highlighting related calendar tasks
  theme.ts             Light/dark toggle
  tree.ts              Parent/subtask tree for the side panel
  lib.ts               Date ranges, drop target parsing, move resolution
  styles.css           All styles: tokens (space, type, color), base controls, shell, then pages
```

## Remote access

The dev server binds to `127.0.0.1` only. To reach it from your other devices, put it behind a private
network proxy such as Tailscale:

```sh
tailscale serve --bg --https 8444 3000
```

`vite.config.ts` already allows `*.ts.net` hosts. The app has no login of its own, and anyone who can
reach it acts with your Todoist token, so never expose it on a public network.

## License

[MIT](LICENSE)
