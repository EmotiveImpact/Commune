export type Key = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "0" | "del";
export const KEYS: Key[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "del"];

/** Pounds stop at six figures (£999,999.99), well past any shared bill. */
export const MAX_WHOLE_DIGITS = 6;

/**
 * The typed amount after one key: at most two
 * decimals, one point, no leading zeros, and a cap on the whole pounds.
 * A key that would break a rule leaves the amount as it was.
 */
export function pressKey(amount: string, key: Key): string {
  if (key === "del") return amount.slice(0, -1);
  if (key === ".") return amount.includes(".") ? amount : `${amount || "0"}.`;
  const [whole, pence] = amount.split(".");
  if (pence !== undefined) return pence.length >= 2 ? amount : amount + key;
  if (whole === "0") return key;
  return whole.length >= MAX_WHOLE_DIGITS ? amount : amount + key;
}

/**
 * What the phone's own number keyboard typed, held to the same rules as one
 * key at a time. A comma is the decimal point (some keyboards show one), unless
 * the text also has a point, when commas are thousands and are dropped.
 */
export function typedAmount(text: string): string {
  const plain = text.includes(".") ? text.replace(/,/g, "") : text.replace(/,/g, ".");
  return [...plain].filter((ch): ch is Key => (KEYS as string[]).includes(ch)).reduce(pressKey, "");
}
