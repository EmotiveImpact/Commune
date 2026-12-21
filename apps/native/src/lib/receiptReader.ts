import { requireOptionalNativeModule } from "expo";
import { readReceiptText, type ReceiptReading, type Seen } from "./receiptText";

type Scan = { status: "scanned"; uri: string } | { status: "cancelled" | "unavailable" | "failed" };
type ReceiptText = { read(uri: string): Promise<Seen>; scan(): Promise<Scan> };

// Built into the iPhone and Android apps (modules/receipt-text). Absent in Expo Go, where receipts are attached and typed in.
// The web build reads with receiptReader.web.ts instead.
const reader = () => requireOptionalNativeModule<ReceiptText>("ReceiptText");

/**
 * Opens the phone's document scanner for one receipt and gives back the
 * squared-up photo. "unavailable" where there is no scanner (or it failed),
 * so the caller can open the ordinary camera instead.
 */
export async function scanReceipt(): Promise<Scan> {
  const native = reader();
  if (!native) return { status: "unavailable" };
  const scan = await native.scan().catch((): Scan => ({ status: "failed" }));
  return scan.status === "failed" ? { status: "unavailable" } : scan;
}

/**
 * Reads the total, shop and date from a receipt photo, on the phone. Null
 * when this phone has nothing to read with; a reading with nothing in it when
 * the photo couldn't be read.
 */
export async function readReceipt(uri: string, options: { today: string; monthFirst?: boolean }): Promise<ReceiptReading | null> {
  const native = reader();
  if (!native) return null;
  const seen = await native.read(uri).catch((): Seen => ({ width: 0, height: 0, lines: [] }));
  return readReceiptText(seen, options);
}
