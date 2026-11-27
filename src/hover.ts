import { useSyncExternalStore } from "react";
import { related, type Graph, type Role } from "./deps";

// Hover state outside React so only cards whose role changes re-render.
let roles = new Map<string, Role>();
const listeners = new Set<() => void>();

export function setHover(g: Graph | null, id: string | null) {
  const next = g && id ? related(g, id) : new Map<string, Role>();
  if (!next.size && !roles.size) return;
  roles = next;
  if (typeof document !== "undefined")
    document.documentElement.toggleAttribute("data-dep-hover", roles.size > 0);
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useHoverRole(id: string): Role | null {
  return useSyncExternalStore(
    subscribe,
    () => roles.get(id) ?? null,
    () => null,
  );
}
