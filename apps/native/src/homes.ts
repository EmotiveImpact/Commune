import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Backend } from "./lib/backend";
import type { HomeInvite, MyHome, MyHomeWork } from "./lib/homes";
import type { MyInvites, TeamInvite } from "./lib/operators";
import type { Commune } from "./lib/types";
import { failure, useApp } from "./state";

/*
 * What a landlord and the people in a home share, as the screens read it
 * (src/lib/homes.ts says what there is). Your home and the drawers it opens
 * show the same copy, so an answer in a drawer is on the page behind it.
 */

type Loaded = { home: MyHome; work: MyHomeWork };
type Held = {
  /** Whose these are. Someone else signing in on this phone starts with nothing. */
  account: string;
  homes: Record<string, Loaded | null>;
  /** Null until it is known. */
  invites: MyInvites | null;
};
const NO_INVITES: MyInvites = { homes: [], teams: [], operator: false };
const NOTHING: Held = { account: "", homes: {}, invites: null };
let held = NOTHING;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = () => held;

function keep(account: string, change: Partial<Held>): void {
  held = { ...(held.account === account ? held : NOTHING), ...change, account };
  for (const listener of [...listeners]) listener();
}
function useHeld(account: string): Held {
  const now = useSyncExternalStore(subscribe, read, read);
  return now.account === account ? now : NOTHING;
}

/** The landlord who pays for a commune, or null. The commune on screen when none is named. */
export function useLandlord(communeId?: string): string | null {
  const { communes, current } = useApp();
  const wanted = communeId ?? current?.commune.id;
  return communes.find((commune) => commune.id === wanted)?.landlord ?? null;
}

/** One commune's home, brought up to date by `load`. Null once no landlord pays for it; undefined until it is known. */
export function useHome(communeId: string | undefined) {
  const { backend, user } = useApp();
  const account = user?.id ?? "";
  const [problem, setProblem] = useState("");
  const loaded = useHeld(account).homes[communeId ?? ""];
  const load = useCallback(async () => {
    if (!communeId || !account) return;
    try {
      const [home, work] = await Promise.all([backend.homes.home(communeId), backend.homes.work(communeId)]);
      setProblem("");
      const homes = held.account === account ? held.homes : {};
      keep(account, { homes: { ...homes, [communeId]: home && work ? { home, work } : null } });
    } catch (cause) { setProblem(failure(cause, "Your home couldn’t be opened. Try again.")); }
  }, [backend, account, communeId]);
  return { loaded, problem, load };
}

// The list of communes the invitations were last asked for with: a new list
// means the app has refreshed. Hardly anyone ever has one, so several cards on
// screen share the one question.
let askedWith: { list: Commune[]; account: string } | null = null;
async function askInvites(backend: Backend, account: string): Promise<void> {
  try {
    keep(account, { invites: await backend.homes.invites() });
  } catch {
    // Someone who can't be told of one sees the app as it always is.
    if (held.account !== account || !held.invites) keep(account, { invites: NO_INVITES });
  }
}

/** Everything `my_home_invites` says about this person, or null until that is known. */
function useMine(): { mine: MyInvites | null; again(): Promise<void> } {
  const { backend, user, communes, status } = useApp();
  const account = user?.id ?? "";
  const { invites } = useHeld(account);
  useEffect(() => {
    if (status !== "ready" || !account || (askedWith?.list === communes && askedWith.account === account)) return;
    askedWith = { list: communes, account };
    void askInvites(backend, account);
  }, [backend, account, communes, status]);
  const again = useCallback(() => askInvites(backend, account), [backend, account]);
  return { mine: invites, again };
}
const open = <T extends { expiresAt: string }>(invites: T[]) => invites.filter((invite) => Date.parse(invite.expiresAt) > Date.now());

/** Homes this person is invited to, or null until that is known. */
export function useHomeInvites(): { invites: HomeInvite[] | null; again(): Promise<void> } {
  const { mine, again } = useMine();
  return { invites: mine && open(mine.homes), again };
}

/** Whether this person has a landlord account or a place on a landlord's team waiting. Null until that is known; `again` asks once more. */
export function useIsLandlord(): { landlord: boolean | null; teams: TeamInvite[]; again(): Promise<void> } {
  const { mine, again } = useMine();
  return { landlord: mine && mine.operator, teams: mine ? open(mine.teams) : [], again };
}
