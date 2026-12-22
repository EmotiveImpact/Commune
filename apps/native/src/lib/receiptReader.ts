import { requireOptionalNativeModule } from "expo";
import { readReceiptParts, type PartsReading, type Seen } from "./receiptText";
/** `pages`: each photo of a receipt taken in parts, top to bottom, read one by one and all kept with the bill; `uri` is the first. */
/** `pages`: each photo of a long receipt taken in parts, read one by one; `uri` is all of them as one picture, to keep with the bill. */
type Scan = { status: "scanned"; uri: string; pages?: string[] } | { status: "cancelled" | "unavailable" | "failed" };
type ReceiptText = { read(uri: string): Promise<Seen>; scan(): Promise<Scan> };

// Built into the iPhone and Android apps (modules/receipt-text). Absent in Expo Go, where receipts are attached and typed in.
// The web build reads with receiptReader.web.ts instead.
const reader = () => requireOptionalNativeModule<ReceiptText>("ReceiptText");
const NOTHING_SEEN: Seen = { width: 0, height: 0, lines: [] };

/**
 * Opens the phone's document scanner for one receipt and gives back the
 * squared-up photo, or photos when a long one was taken in parts.
 * "unavailable" where there is no scanner (or it failed), so the caller can
 * open the ordinary camera instead.
 */
export async function scanReceipt(): Promise<Scan> {
  const native = reader();
  if (!native) return { status: "unavailable" };
  const scan = await native.scan().catch((): Scan => ({ status: "failed" }));
  return scan.status === "failed" ? { status: "unavailable" } : scan;
}

/**
 * Reads the total, shop, date and each line from a receipt, on the phone: one
 * photo, or a long receipt's parts, each read on its own and joined where
 * their lines repeat. Null when this phone has nothing to read with; a
 * reading with nothing in it when the photos couldn't be read.
 */
export async function readReceipt(uris: string[], options: { today: string; monthFirst?: boolean }): Promise<PartsReading | null> {
  const native = reader();
  if (!native) return null;
  const parts: Seen[] = [];
  // One at a time: each photo is read at full size, so they aren't all held at once.
  for (const uri of uris) parts.push(await native.read(uri).catch(() => NOTHING_SEEN));
  return readReceiptParts(parts, options);
}
