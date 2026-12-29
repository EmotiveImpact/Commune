import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "expo-router";
import { useIsLandlord } from "./homes";
import type { Backend } from "./lib/backend";
import { can } from "./lib/operatorLogic";
import type { OperatorAccount, OperatorBilling, OperatorWork } from "./lib/operators";
import { failure, useApp } from "./state";

/*
 * The landlord's account, as its screens read it (src/lib/operators.ts says
 * what there is). Every tab, page and drawer shows the same copy, so an answer
 * in a drawer is on the page behind it. It never loads a commune.
 */

export type Desk = {
  /** Null for someone with no landlord account. */
  account: OperatorAccount | null;
  /** Null for the billing role, who sees none of it. */
  work: OperatorWork | null;
  /** Null for a role that doesn't deal with money. */
  billing: OperatorBilling | null;
};
type Held = { person: string; desk?: Desk };
let held: Held = { person: "" };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = () => held;

async function fetchDesk(backend: Backend, person: string): Promise<void> {
  const { operators } = backend;
  const account = await operators.account();
  const open = !!account && account.operator.status !== "refused" && account.operator.status !== "closed";
  const [work, billing] = await Promise.all([
    open && account.me.role !== "billing" ? operators.work() : null,
    open && can(account.me.role, "billing") ? operators.billing() : null,
  ]);
  held = { person, desk: { account, work, billing } };
  for (const listener of [...listeners]) listener();
}

/** The landlord's account, brought up to date by `load`. `desk` is undefined until it is known. */
export function useOperator() {
  const { backend, user } = useApp();
  const person = user?.id ?? "";
  const now = useSyncExternalStore(subscribe, read, read);
  const [problem, setProblem] = useState("");
  const load = useCallback(async () => {
    if (!person) return;
    try { await fetchDesk(backend, person); setProblem(""); } catch (cause) { setProblem(failure(cause, "Your account couldn’t be opened. Try again.")); }
  }, [backend, person]);
  /** Runs a command, then reads the account again. Saved, whether or not it can be read straight away. */
  const save = useCallback(async <T,>(name: string, args: Record<string, unknown>): Promise<T> => {
    const value = await backend.operators.run<T>(name, args);
    await fetchDesk(backend, person).catch(() => undefined);
    return value;
  }, [backend, person]);
  return { desk: now.person === person ? now.desk : undefined, problem, load, save };
}

/** The name on this person's landlord account, for the way in to it. Null for everyone else, who never asks for one. */
export function useLandlordAccount(): { name: string | null; landlord: boolean | null } {
  const { landlord } = useIsLandlord();
  const { desk, load } = useOperator();
  const missing = landlord === true && !desk;
  useEffect(() => { if (missing) void load(); }, [missing, load]);
  return { landlord, name: landlord ? desk?.account?.operator.name ?? "Your landlord account" : null };
}

let openedFor = "";
/** A tapped alert has already brought them to their homes. */
export function landlordOpened(person: string): void { openedFor = person; }
/** A landlord with no commune of their own starts on their homes, once each time the app opens. The menu's way back stays open to them. */
export function useLandlordFirst(): void {
  const router = useRouter();
  const { status, user, communes } = useApp();
  const { landlord } = useIsLandlord();
  const person = user?.id ?? "";
  const opens = status === "ready" && !!landlord && !communes.length && openedFor !== person;
  useEffect(() => { if (opens) { openedFor = person; router.push("/landlord"); } }, [opens, person, router]);
}
