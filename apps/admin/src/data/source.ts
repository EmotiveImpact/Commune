import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

// The admin asks the database's own functions by name, and the database decides
// what each role may have. Three places can answer: made-up numbers in the
// sample build, the loopback API while developing, and Neon's Data API.
export const SAMPLE = import.meta.env.VITE_ADMIN_SAMPLE === "1";

export class CallError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (SAMPLE) return (await import("./sample")).answer(name, args) as T;
  if (import.meta.env.PROD) return (await import("./hosted")).callHosted(name, args) as Promise<T>;
  return (await local<{ value: T }>(`/admin/call/${name}`, args)).value;
}

async function local<T>(path: string, input: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  const answer = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !answer) throw new CallError(answer?.error ?? "That didn’t work. Try again.", response.status);
  return answer;
}

export async function signIn(email: string, password: string): Promise<void> {
  if (import.meta.env.PROD) await (await import("./hosted")).signInHosted(email, password);
  else await local("/auth/login", { email, password });
  changed();
}
export async function signOut(): Promise<void> {
  if (SAMPLE) return;
  if (import.meta.env.PROD) await (await import("./hosted")).signOutHosted();
  else await local("/auth/logout", {});
  kept.clear();
  changed();
}

/** Opens a document a landlord sent, in a tab of its own. */
export async function openFile(id: string): Promise<void> {
  if (SAMPLE) throw new CallError("The sample has no real documents.", 404);
  const response = import.meta.env.PROD ? await (await import("./hosted")).hostedFile(id) : await fetch(`/api/files/${id}`, { credentials: "same-origin" });
  if (!response.ok) throw new CallError("That file couldn’t be opened. Try again.", response.status);
  const address = URL.createObjectURL(await response.blob());
  window.open(address, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

// What has been read is kept, so a page opens at once and then catches up.
type Kept = { data?: unknown; error?: CallError };
const kept = new Map<string, Kept>();
let version = 0;
const asking = new Map<string, Promise<void>>();
const watching = new Set<() => void>();
const watch = (listener: () => void) => { watching.add(listener); return () => { watching.delete(listener); }; };
/** Something was changed: every page on screen reads again. */
export function changed(forget = false) { if (forget) kept.clear(); version += 1; for (const listener of watching) listener(); }

export type Read<T> = { data: T | undefined; error: CallError | undefined; again: () => void };

/** One function's answer. `every` reads it again on a timer, only while the page is being looked at, because a
 *  screen that keeps asking keeps the database awake. Null asks nothing. */
export function useCall<T>(name: string | null, args?: Record<string, unknown>, every?: number): Read<T> {
  const key = name ? `${name} ${JSON.stringify(args ?? {})}` : "";
  const now = useSyncExternalStore(watch, () => version);
  const [, draw] = useState(0), [turn, setTurn] = useState(0);
  const again = useCallback(() => setTurn((value) => value + 1), []);
  useEffect(() => {
    if (!name) return undefined;
    let gone = false;
    // Two parts of a page that want the same thing at the same moment ask once.
    const asks = `${now} ${turn} ${key}`;
    let asked = asking.get(asks);
    if (!asked) {
      asked = call<T>(name, args).then((data) => { kept.set(key, { data }); }, (error: unknown) => { kept.set(key, { data: kept.get(key)?.data, error: error instanceof CallError ? error : new CallError(SAMPLE ? (error as Error).message : "Commune can’t be reached. Check your connection.", 0) }); })
        .finally(() => asking.delete(asks));
      asking.set(asks, asked);
    }
    void asked.then(() => { if (!gone) draw((value) => value + 1); });
    return () => { gone = true; };
    // `key` stands for the name and its arguments.
  }, [key, now, turn]);
  useEffect(() => {
    if (!every || !name) return undefined;
    const timer = setInterval(() => { if (!document.hidden) again(); }, every);
    return () => clearInterval(timer);
  }, [every, name, again]);
  const found = kept.get(key);
  return { data: found?.data as T | undefined, error: found?.error, again };
}
