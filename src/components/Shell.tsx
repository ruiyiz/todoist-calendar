import { Link, useRouterState } from "@tanstack/react-router";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useTheme } from "../theme";

// App shell: nav rail | side panel | main column. Pages render a Workspace
// with their own panel content; the rail lives in the root layout.

const LAYOUT_KEY = "sidebar-layout";
export const SIDEBAR_DEFAULT_WIDTH = 280;
const MIN_WIDTH = 200;
const MAX_WIDTH = 640;
const clampWidth = (w: number) =>
  Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)));

type Layout = { width: number; collapsed: boolean };

function loadLayout(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "{}");
    return {
      width: clampWidth(Number(saved.width) || SIDEBAR_DEFAULT_WIDTH),
      collapsed: saved.collapsed === true,
    };
  } catch {
    return { width: SIDEBAR_DEFAULT_WIDTH, collapsed: false };
  }
}

function saveLayout(layout: Layout) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {}
}

function useSidebarLayout() {
  const [layout, setLayout] = useState(loadLayout);

  const resize = useCallback((width: number, done = false) => {
    setLayout((prev) => {
      const next = { ...prev, width: clampWidth(width) };
      if (done) saveLayout(next);
      return next;
    });
  }, []);

  const toggle = useCallback(() => {
    setLayout((prev) => {
      const next = { ...prev, collapsed: !prev.collapsed };
      saveLayout(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable='true']"))
        return;
      e.preventDefault();
      toggle();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [toggle]);

  return { ...layout, resize, toggle };
}

type Panel = ReturnType<typeof useSidebarLayout>;
const PanelContext = createContext<Panel | null>(null);
const usePanel = () => useContext(PanelContext)!;

export function Workspace({
  sidebar,
  children,
}: {
  sidebar: ReactNode;
  children: ReactNode;
}) {
  const panel = useSidebarLayout();
  return (
    <PanelContext.Provider value={panel}>
      <div
        className={panel.collapsed ? "workspace is-collapsed" : "workspace"}
        style={{ "--panel-w": `${panel.width}px` } as CSSProperties}
      >
        {!panel.collapsed && sidebar}
        <main className="main">{children}</main>
      </div>
    </PanelContext.Provider>
  );
}

function startResize(
  e: ReactPointerEvent<HTMLDivElement>,
  onResize: Panel["resize"],
) {
  if (e.button !== 0) return;
  e.preventDefault();
  const left = e.currentTarget.parentElement!.getBoundingClientRect().left;
  const widthAt = (ev: PointerEvent) => ev.clientX - left;
  document.body.classList.add("is-resizing");
  const move = (ev: PointerEvent) => onResize(widthAt(ev));
  const up = (ev: PointerEvent) => {
    onResize(widthAt(ev), true);
    document.body.classList.remove("is-resizing");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

// Side panel frame: header row aligned with the page header, optional
// controls and search, then a scrolling body.
export function SidePanel({
  title,
  count,
  actions,
  controls,
  search,
  onSearch,
  placeholder,
  children,
}: {
  title: string;
  count?: number;
  actions?: ReactNode;
  controls?: ReactNode;
  search: string;
  onSearch: (q: string) => void;
  placeholder: string;
  children: ReactNode;
}) {
  const panel = usePanel();
  return (
    <aside className="panel">
      <div className="panel__head">
        <h2>{title}</h2>
        {count !== undefined && <span className="count">{count}</span>}
        <span className="spacer" />
        {actions}
        <button
          className="btn btn--icon btn--quiet"
          onClick={panel.toggle}
          aria-label="Hide sidebar"
          title="Hide sidebar ([)"
        >
          <Icon name="panel" />
        </button>
      </div>
      {controls && <div className="panel__controls">{controls}</div>}
      <input
        className="input panel__search"
        type="search"
        placeholder={placeholder}
        value={search}
        onChange={(e) => onSearch(e.target.value)}
      />
      {children}
      <div
        className="panel__resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        title="Drag to resize, double-click to reset"
        onPointerDown={(e) => startResize(e, panel.resize)}
        onDoubleClick={() => panel.resize(SIDEBAR_DEFAULT_WIDTH, true)}
      />
    </aside>
  );
}

// Page header: [show panel] title, leading controls, status | actions.
export function PageHeader({
  title,
  lead,
  busy,
  actions,
}: {
  title: ReactNode;
  lead?: ReactNode;
  busy?: boolean;
  actions?: ReactNode;
}) {
  const panel = usePanel();
  return (
    <header className="header">
      <div className="header__lead">
        {panel.collapsed && (
          <button
            className="btn btn--icon btn--quiet"
            onClick={panel.toggle}
            aria-label="Show sidebar"
            title="Show sidebar ([)"
          >
            <Icon name="panel" />
          </button>
        )}
        {lead}
        <h1>{title}</h1>
        {busy && <span className="spinner" />}
      </div>
      <div className="header__actions">{actions}</div>
    </header>
  );
}

// Each module's last search params (project, filters, view), so switching
// modules from the rail returns to where you were. Saved without the
// calendar date, so a new visit opens on today.
const NAV_KEY = "nav-search";
type Saved = Record<string, Record<string, unknown>>;

function useModuleSearch() {
  const location = useRouterState({ select: (s) => s.location });
  const [saved, setSaved] = useState<Saved>({});
  useEffect(() => {
    try {
      setSaved(JSON.parse(localStorage.getItem(NAV_KEY) ?? "{}"));
    } catch {}
  }, []);
  useEffect(() => {
    const search = location.search as Record<string, unknown>;
    setSaved((prev) => {
      const next = { ...prev, [location.pathname]: search };
      try {
        const kept = Object.fromEntries(
          Object.entries(next).map(([path, { date: _, ...rest }]) => [
            path,
            rest,
          ]),
        );
        localStorage.setItem(NAV_KEY, JSON.stringify(kept));
      } catch {}
      return next;
    });
  }, [location.pathname, location.searchStr]);
  return (path: string) => (saved[path] ?? {}) as never;
}

export function Rail() {
  const { theme, toggle } = useTheme();
  const searchFor = useModuleSearch();
  return (
    <nav className="rail" aria-label="Main">
      <div className="rail__mark" aria-hidden />
      <Link
        to="/"
        search={searchFor("/")}
        className="rail__item"
        activeOptions={{ exact: true, includeSearch: false }}
      >
        <Icon name="calendar" />
        <span>Calendar</span>
      </Link>
      <Link
        to="/graph"
        search={searchFor("/graph")}
        className="rail__item"
        activeOptions={{ includeSearch: false }}
      >
        <Icon name="graph" />
        <span>Task Graph</span>
      </Link>
      <span className="spacer" />
      <button
        className="rail__item rail__theme"
        onClick={toggle}
        aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
        title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
      >
        <Icon name={theme === "dark" ? "sun" : "moon"} />
        <span>{theme === "dark" ? "Light" : "Dark"}</span>
      </button>
    </nav>
  );
}

const PATHS: Record<string, ReactNode> = {
  calendar: (
    <>
      <rect x="3" y="4.5" width="14" height="12" rx="2" />
      <path d="M3 8.5h14M7 2.5v4M13 2.5v4" />
    </>
  ),
  graph: (
    <>
      <rect x="2" y="3" width="5" height="4" rx="1" />
      <rect x="13" y="3" width="5" height="4" rx="1" />
      <rect x="13" y="13" width="5" height="4" rx="1" />
      <path d="M7 5h6M7 5c3 0 3 10 6 10" />
    </>
  ),
  sun: (
    <>
      <circle cx="10" cy="10" r="3.5" />
      <path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4" />
    </>
  ),
  moon: <path d="M16 12.5A6.5 6.5 0 0 1 7.5 4a6.5 6.5 0 1 0 8.5 8.5Z" />,
  panel: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <path d="M8 4v12" />
    </>
  ),
};

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {PATHS[name]}
    </svg>
  );
}
