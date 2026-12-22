import { addDays } from "../lib/format";
import type { Backend, TaskInput } from "../lib/backend";
import type { Kind } from "./stories";

/** The line icons on the chips, drawn on a 24-point square. */
export const CHIP_ICONS = {
  home: "M4 11l8-7 8 7v9H4z", bolt: "M13 3L5 13h6l-1 8 8-10h-6z", drop: "M12 3c4 5 6 8 6 11a6 6 0 01-12 0c0-3 2-6 6-11z",
  wifi: "M3 9a14 14 0 0118 0M6 12.5a9 9 0 0112 0M9 16a4 4 0 016 0M12 19h.01", bank: "M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18",
  cart: "M3 4h2l2.5 11h11L21 7H7M9 19h.01M17 19h.01", bag: "M5 8h14l-1 12H6zM9 8a3 3 0 016 0", tv: "M5 5h14a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2zM9 21h6",
  bin: "M5 7h14M9 7V4h6v3M6 7l1 13h10l1-13", spray: "M8 10h6v11H8zM10 10V6h3l4-2M17 7h2M17 10h2", leaf: "M5 19C5 10 11 5 20 4c0 9-5 15-14 15zM5 19l7-7", sock: "M9 3h6v9l3 4a3 3 0 01-4.5 4L8 15V3",
  cup: "M5 8h12v6a5 5 0 01-5 5h-2a5 5 0 01-5-5zM17 10h1.5a2.5 2.5 0 010 5H17M9 4v1.5M13 4v1.5", car: "M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v2.5M17 16v2.5", ticket: "M3 7h18v3.5a1.5 1.5 0 000 3V17H3v-3.5a1.5 1.5 0 000-3zM14 7v2M14 11v2M14 15v2",
  gift: "M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2 0-4.5-.6-4.5-2.4C7.5 3 9.5 2.8 12 7zM12 7c2 0 4.5-.6 4.5-2.4C16.5 3 14.5 2.8 12 7z",
};
export type ChipIconName = keyof typeof CHIP_ICONS;

/** One thing a commune can share: its name on the chip, its icon, and whether it starts picked. */
export type ShareChip = [name: string, icon: ChipIconName, picked: boolean];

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
