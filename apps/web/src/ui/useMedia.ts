import { useCallback, useSyncExternalStore } from "react";

/** Whether a media query matches, kept up to date as the window changes. False where there is no way to ask. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const list = globalThis.matchMedia?.(query);
    list?.addEventListener?.("change", changed);
    return () => list?.removeEventListener?.("change", changed);
  }, [query]);
  return useSyncExternalStore(subscribe, () => globalThis.matchMedia?.(query).matches === true);
}
