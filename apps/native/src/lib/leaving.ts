import { firstName, longDate } from "./format";
import { monthEnd, said } from "./operatorLogic";
import type { OperatorAccount } from "./operators";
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

/** The same for a landlord's account, whose team also arrives in the order they joined (0061). */
export function landlordLine({ me, team, homes, today }: OperatorAccount): string {
  const others = team.filter((person) => person.id !== me.id);
  if (others.some((person) => person.role === "owner")) return "Carries on without you";
  if (others.length) return `${firstName(others[0].name)} becomes the owner`;
  const covered = homes.some(said);
  return `Only you are on its team, so it closes too.${covered ? ` Its homes stay covered until ${longDate(monthEnd(today))}.` : ""}`;
}

/** What is still open between them and other people, or null when nothing is. Amounts as already written. */
export function unsettledLine(owe: string, owed: string): string | null {
  if (!owe && !owed) return null;
  const what = owe && owed ? `You still owe ${owe} and are owed ${owed}.` : owe ? `You still owe ${owe}.` : `You’re still owed ${owed}.`;
  return `${what} Deleting your account doesn’t settle it, and the bills stay for everyone else.`;
}
