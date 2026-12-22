import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useApp } from "../state";
import { useMedia } from "./useMedia";
import "./Beside.css";

/** From here up there is room for a list and what is chosen in it, side by side. */
const ROOM = "(min-width: 1180px)";

export const useRoomBeside = () => useMedia(ROOM);

/** Whether the address's bill shows beside Expenses, in place of a window over it. */
export function useBillBeside(): boolean {
  const { screen, window, expenseRead, emptyHub } = useApp();
  const room = useRoomBeside();
  return room && screen === "expenses" && window === "expense" && !expenseRead && !emptyHub;
}

/** What is chosen in the list, beside it. It stays in view while the list scrolls, and starts at its top for each choice. */
export function Beside({ label, chosen, className, children }: { label: string; chosen: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (ref.current) ref.current.scrollTop = 0; }, [chosen]);
  return <section ref={ref} className={className ? `c-beside ${className}` : "c-beside"} aria-label={label}>{children}</section>;
}

/** Up and Down move through a list whose choice shows beside it. */
export function moveThroughList(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button.r-row-title.is-open")];
  const at = rows.indexOf(event.target as HTMLButtonElement);
  if (at < 0) return;
  event.preventDefault();
  const next = rows[at + step];
  next?.focus();
  next?.click();
}
