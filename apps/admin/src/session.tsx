import { createContext, useContext } from "react";
import { call, changed, useCall } from "./data/source";
import type { Page } from "./data/roles";
import type { Board, LocalArea, Me, Overview, Role, Stage, Watch, Work } from "./data/types";
import { say } from "./ui/kit";
import { STAGES } from "./data/stages";

export type Showing = { kind: "work" | "landlord" | "person"; id: string } | null;
export type Session = {
  me: Me & { role: Role };
  /** Opens a page, at a place on the map when one is named. */
  go: (page: Page, place?: string) => void;
  /** Opens a window over whatever is on screen. */
  show: (what: Showing) => void;
};
export const SessionContext = createContext<Session | null>(null);
export const useSession = () => useContext(SessionContext)!;

const LIVE = 60_000;
export const useOverview = () => useCall<Overview>("admin_overview");
export const useWatch = () => useCall<Watch>(useSession().me.role === "owner" ? "admin_watch" : null);
export const useBoard = () => useCall<Board>(useSession().me.role === "viewer" ? null : "admin_board", undefined, LIVE);
export const useLocal = () => useCall<LocalArea[]>(["owner", "support", "viewer"].includes(useSession().me.role) ? "admin_local" : null);

/** Moves one piece of work, and offers to put it back. */
export async function moveWork(work: Work, state: Stage, holder: string | null, words?: string): Promise<void> {
  const move = (to: Stage, who: string | null, version: number) => call("move_admin_work", { p_work_id: work.id, p_state: to, p_holder: who, p_expected_version: version });
  try {
    await move(state, holder, work.version);
    say(words ?? `Moved to “${STAGES.find(([id]) => id === state)![1]}”`, () => { void move(work.state, work.holder, work.version + 1).then(() => say("Put back"), (error: Error) => say(error.message)).finally(changed); });
  } catch (error) { say((error as Error).message); }
  changed();
}
/** What pressing a piece of work opens: the landlord, the person, or the work itself. */
export const openingOf = (work: Work): Showing => (work.kind === "landlord" && work.subject ? { kind: "landlord", id: work.subject } : { kind: "work", id: work.id });
