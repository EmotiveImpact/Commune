import { addDays } from "../lib/format";
import type { Backend, TaskInput } from "../lib/backend";
import type { Kind } from "./stories";

/** One thing a commune can share: its name on the chip, its icon, and whether it starts picked. */
export type ShareChip = [name: string, icon: string, picked: boolean];

const HOME = {
  money: [["Rent", "home", true], ["Energy", "bolt", true], ["Water", "drop", false], ["Internet", "wifi", true], ["Council tax", "bank", true], ["Food shop", "cart", false], ["Takeaways", "bag", false], ["Streaming", "tv", false]] as ShareChip[],
  chores: [["Bins", "bin", true], ["Cleaning", "spray", true], ["Plants", "leaf", false], ["Laundry", "sock", false]] as ShareChip[],
};
const TRIP = {
  money: [["Place to stay", "home", true], ["Travel", "bag", true], ["Food shop", "cart", true], ["Meals out", "cup", true], ["Taxis", "car", false], ["Tickets", "ticket", false]] as ShareChip[],
  chores: [["Cooking", "cup", false], ["Washing up", "drop", false]] as ShareChip[],
};
const WORK = {
  money: [["Rent", "home", true], ["Internet", "wifi", true], ["Energy", "bolt", false], ["Supplies", "bag", true], ["Coffee", "cup", false], ["Lunches", "cart", false], ["Software", "tv", false]] as ShareChip[],
  chores: [["Kitchen", "spray", true], ["Bins", "bin", true], ["Plants", "leaf", false]] as ShareChip[],
};
const OTHER = {
  money: [["Supplies", "bag", true], ["Food and drink", "cart", true], ["Travel", "car", false], ["Tickets", "ticket", false], ["Gifts", "gift", false], ["Fees", "bank", false]] as ShareChip[],
  chores: [["Tidying up", "spray", false], ["Shopping", "cart", false]] as ShareChip[],
};

/** What each kind of commune is asked about: council tax for a home, not for a week in Lisbon. */
export const SHARES: Record<Kind, { money: ShareChip[]; chores: ShareChip[] }> = {
  "A home": HOME, "A trip": TRIP, "A workspace": WORK, "Something else": OTHER,
};
/** The picks a kind starts with. */
export const startingPicks = (kind: Kind) => ({ money: SHARES[kind].money.map((x) => x[2]), chores: SHARES[kind].chores.map((x) => x[2]) });
export const picked = (chips: ShareChip[], on: boolean[]) => chips.filter((_, i) => on[i]).map(([name]) => name);

/** How a picked chore reads on the chores list. */
const CHORE_TITLE: Record<string, string> = {
  Bins: "Put the bins out", Cleaning: "Do the cleaning", Plants: "Water the plants", Laundry: "Do the laundry",
  Cooking: "Cook dinner", "Washing up": "Do the washing up", Kitchen: "Clean the kitchen", "Tidying up": "Tidy up", Shopping: "Do the shopping",
};

/**
 * The picked chores as real ones: weekly, first due in a week so day one is
 * not a list of jobs, and open to anyone until there are people to take turns.
 */
export function choresToStart(names: string[], today: string): TaskInput[] {
  return names.map((name) => ({ title: CHORE_TITLE[name] ?? name, date: addDays(today, 7), assigneeId: null, rotationIds: null, repeat: "weekly" as const, notes: null }));
}

/** Starts them. One that fails is left out; it can be added from Chores. */
export async function startChores(backend: Backend, communeId: string, names: string[], today: string) {
  for (const chore of choresToStart(names, today)) await backend.addTask(communeId, chore).catch(() => undefined);
}

/** The picked bills that still need an amount: gone from the list once a bill of that name is in, whatever its case. */
export function billsToAdd(names: string[], added: Array<{ title: string }>): string[] {
  const have = new Set(added.map((bill) => bill.title.trim().toLowerCase()));
  return names.filter((name) => !have.has(name.toLowerCase()));
}
