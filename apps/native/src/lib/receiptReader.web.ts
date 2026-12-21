import { readReceiptParts, seenFromCorners, type CorneredText, type PartsReading, type Seen } from "./receiptText";

/*
 * The browser's receipt reader, for the web build. The phones read with their
 * own built-in readers (receiptReader.ts); a browser has none, so this hands
 * the photo to PP-OCRv6 tiny running in a worker (web-reader/, built into
 * public/receipt-reader). The photo is read on the device and sent nowhere.
 * The first reading fetches the reader (about 13 MB, then kept by the browser).
 */

type Scan = { status: "scanned"; uri: string; pages?: string[] } | { status: "cancelled" | "unavailable" | "failed" };
type Answer =
  | { id: number; width: number; height: number; boxes: CorneredText[] }
  | { id: number; error: string; started: boolean };

const READER = `${process.env.EXPO_BASE_URL ?? ""}/receipt-reader/reader.js`;
/** Longer than a first reading on a slow connection takes; after it the bill is typed in as before. */
const PATIENCE_MS = 90_000;

// Undefined until first asked for; null where this browser can't run the reader or its files aren't there.
let worker: Worker | null | undefined;
let asked = 0;
const waiting = new Map<number, (answer: Answer | null) => void>();

function readerWorker(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") return (worker = null);
  try {
    worker = new Worker(READER, { type: "module", name: "receipt-reader" });
  } catch {
    return (worker = null);
  }
  worker.addEventListener("message", (event: MessageEvent<Answer>) => {
    const answer = waiting.get(event.data.id);
    waiting.delete(event.data.id);
    answer?.(event.data);
  });
  // The reader's files are missing or it broke outright: whoever is waiting types the bill in, and it isn't tried again.
  worker.addEventListener("error", () => {
    worker?.terminate();
    worker = null;
    for (const answer of waiting.values()) answer(null);
    waiting.clear();
  });
  return worker;
}

/** A browser has no document scanner: the ordinary camera or a photo from the library is used instead. */
export async function scanReceipt(): Promise<Scan> {
  return { status: "unavailable" };
}

const NOTHING_SEEN: Seen = { width: 0, height: 0, lines: [] };

/** What the reader saw on one photo; nothing when it couldn't read it; null when this browser can't read at all. */
async function see(reader: Worker, uri: string): Promise<Seen | null> {
  const photo = await fetch(uri).then((response) => response.blob()).catch(() => null);
  if (!photo) return NOTHING_SEEN;
  const id = ++asked;
  const answer = await new Promise<Answer | null>((resolve) => {
    const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, PATIENCE_MS);
    waiting.set(id, (got) => { clearTimeout(timer); resolve(got); });
    reader.postMessage({ id, photo });
  });
  if (!answer) return null;
  if ("error" in answer) return answer.started ? NOTHING_SEEN : null;
  return seenFromCorners(answer.width, answer.height, answer.boxes);
}

/**
 * Reads the total, shop, date and each line from a receipt, in the browser:
 * one photo, or a long receipt's parts, each read on its own and joined where
 * their lines repeat. Null when the browser can't run the reader (the bill is
 * typed in); a reading with nothing in it when the photos couldn't be read.
 */
export async function readReceipt(uris: string[], options: { today: string; monthFirst?: boolean }): Promise<PartsReading | null> {
  const reader = readerWorker();
  if (!reader) return null;
  const parts: Seen[] = [];
  for (const uri of uris) {
    const seen = await see(reader, uri);
    if (!seen) return null;
    parts.push(seen);
  }
  return readReceiptParts(parts, options);
}
