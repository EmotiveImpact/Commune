import { firstName } from "./format";
import type { Commune, Snapshot } from "./types";

/**
 * What becomes of each commune when someone deletes their account. The
 * database decides (delete_my_account, migration 0056); this says the same
 * beforehand, from what the phone already has.
 */
export type Parting = {
  commune: Commune;
  /** Nobody else is in it, so it is deleted too. */
  goes: boolean;
  /** Who becomes the admin, when the person leaving is the only one. First name. */
  heir: string | null;
};

export function partings(snapshots: Snapshot[], viewerId: string): Parting[] {
  return snapshots.map(({ commune, members }) => {
    const others = members.filter((member) => member.active !== false && member.userId !== viewerId);
    // Members arrive in the order they joined: the one who has been there longest is first.
    const heir = others.length && !others.some((member) => member.role === "admin") ? firstName(others[0].name) : null;
    return { commune, goes: others.length === 0, heir };
  });
}

/** The line under a commune's name. */
export function partingLine({ goes, heir }: Parting): string {
  if (goes) return "Only you are in it, so it’s deleted too";
  return heir ? `${heir} becomes the admin` : "Carries on without you";
}

/**
 * What is still open between them and other people, or null when nothing is. Amounts as already written.
 * `held` is the part of what they owe that can't be paid yet, because a payment on the same share waits for an answer.
 */
export function unsettledLine(owe: string, owed: string, held = ""): string | null {
  if (!owe && !owed) return null;
  const what = owe && owed ? `You still owe ${owe} and are owed ${owed}.` : owe ? `You still owe ${owe}.` : `You’re still owed ${owed}.`;
  const wait = held ? ` ${held === owe && !owed ? "It" : `${held} of what you owe`} can be paid once a payment you’ve already sent is confirmed.` : "";
  return `${what}${wait} Deleting your account doesn’t settle it, and the bills stay for everyone else.`;
}
