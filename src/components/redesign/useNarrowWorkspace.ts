import { useSyncExternalStore } from "react";

// Match the workspace's Tailwind md breakpoint.
const query = "(max-width: 47.99rem)";

function subscribe(update: () => void) {
  const media = window.matchMedia?.(query);
  media?.addEventListener?.("change", update);
  return () => media?.removeEventListener?.("change", update);
}

export function useNarrowWorkspace() {
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false, () => false);
}
