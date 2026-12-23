import AsyncStorage from "@react-native-async-storage/async-storage";
import { DEFAULT_SAVED, readPrefs } from "./prefsStore";

/**
 * Keeps what this phone remembers with the data it belongs to.
 *
 * Some things live on the phone and never reach the server: what was picked
 * in the opening, records waiting for a signal, receipt photos, commune
 * covers. They only make sense beside the communes they were made with, so
 * a phone that moves from the sample data to real accounts (or back) starts
 * those afresh, and keeps the choices that are about the phone itself: light
 * or dark, the Hub's tabs, the lock and which notifications to send.
 */
const WORLD_STORE = "commune.world.v1";
const PREFS_STORE = "commune.prefs.v1";
/** Tied to one set of communes: useless, or wrong, beside any other. */
export const TIED_STORES = [
  "commune.opening.v1", "commune.outbox.v1", "commune.receipts.v1", "commune.billItems.v1",
  "commune.demoPlan.v1", "commune.firstday.v1", "commune.owner.v1",
] as const;

export const SAMPLE_WORLD = "sample";

/** Which data this build shows: the sample communes, or the server at an address. */
export function worldOf(env: { authUrl?: string; api?: string }): string {
  const address = env.authUrl?.trim() || env.api?.trim();
  return address ? address.replace(/\/+$/, "") : SAMPLE_WORLD;
}

type Store = Pick<typeof AsyncStorage, "getItem" | "setItem" | "multiRemove">;

/**
 * Run once before anything reads the phone's storage. True when something
 * was started afresh. Builds before this one left no mark, and all of them
 * showed the sample communes.
 */
export async function settleWorld(world: string, store: Store = AsyncStorage): Promise<boolean> {
  const last = (await store.getItem(WORLD_STORE)) ?? SAMPLE_WORLD;
  if (last !== world) {
    await store.multiRemove([...TIED_STORES]);
    const prefs = await store.getItem(PREFS_STORE);
    if (prefs) await store.setItem(PREFS_STORE, JSON.stringify({ ...readPrefs(prefs), ...PERSONAL_PREFS }));
  }
  await store.setItem(WORLD_STORE, world);
  return last !== world;
}

/** The choices that belong to a person, and not to the phone they made them on. */
export const PERSONAL_PREFS = { displayName: DEFAULT_SAVED.displayName, photoUri: DEFAULT_SAVED.photoUri, covers: DEFAULT_SAVED.covers };

/** The account that last used Commune on this phone, by id. */
export const OWNER_STORE = "commune.owner.v1";

/** Whether what the phone remembers belongs to someone else. The first account to sign in takes it as it is. */
export function someoneElse(owner: string | null, userId: string): boolean {
  return !!owner && owner !== userId;
}
